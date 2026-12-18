package memberlife

import (
	"context"
	"crypto/hmac"
	"errors"
	"strconv"
	"time"

	"github.com/ithtelab/swan-ui/backend/apps/api/internal/authsession"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const dbNow = `floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint`

// A separate erasure worker can postpone a blocked cleanup by moving due.
// Such a delay must never revive a proof beyond the original 24-hour window.
const withinGrace = `requested>0 AND requested<=` + dbNow + `
	AND requested>` + dbNow + `-86400000 AND due>` + dbNow

type account struct {
	id, login, name, address    string
	verified                    int64
	salt, hash                  []byte
	person                      bool
	personVersion, emailVersion string
	deletion                    string
	tokenHash                   []byte
}

// Include the row versions to reject a disable/enable or email reassignment
// even if a later transaction restores all the original field values.
func (g *codeGuard) binding(a account) signature {
	return g.mac("binding", a.id, a.login, a.name, string(a.salt), string(a.hash),
		a.address, strconv.FormatInt(a.verified, 10), a.personVersion, a.emailVersion, a.deletion, string(a.tokenHash))
}

type reader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

type lookup struct {
	session, address, login string
	cancelHash              []byte
}

func (l lookup) read(ctx context.Context, db reader, lock bool) (account, error) {
	const fields = `SELECT a.id,a.login,a.name,a.salt,a.password_hash,
	coalesce(e.address,''),coalesce(e.verified,0),coalesce(p.xmin::text,''),coalesce(e.xmin::text,''),`
	const tables = ` FROM main.accounts a LEFT JOIN ops.people p ON p.id=a.id
	LEFT JOIN ops.emails e ON e.owner=a.id `
	const scope = ` AND NOT EXISTS(SELECT 1 FROM ops.staff_access s WHERE s.account=a.id)
	AND (e.owner IS NULL OR (e.verified>0 AND e.address<>''))`
	var sql string
	var args []any
	if l.cancelHash != nil || l.login != "" {
		sql = fields + `d.person_existed=1,d.deletion,d.token_hash` + tables + `
		JOIN ops.deletion_requests d ON d.owner=a.id
		JOIN ops.deletion_secrets saved ON saved.owner=a.id
		WHERE p.role='user' AND p.disabled=1 AND d.role='user' AND d.previous_disabled=0
		AND d.person_existed IN (0,1) AND d.login=a.login AND d.name=a.name
		AND d.deletion<>'' AND octet_length(d.token_hash)=32 AND octet_length(saved.password_hash)=64
		AND ` + withinGrace + scope
		if l.cancelHash != nil {
			sql += ` AND d.token_hash=$1`
			args = []any{l.cancelHash}
		} else {
			sql += ` AND d.login=$1 AND e.address=$2`
			args = []any{l.login, l.address}
		}
	} else {
		sql = fields + `p.id IS NOT NULL,''::text,NULL::bytea` + tables + `
		WHERE (p.id IS NULL OR (p.role='user' AND p.disabled=0))
		AND NOT EXISTS(SELECT 1 FROM ops.deletion_requests d WHERE d.owner=a.id)` + scope
		if l.session != "" {
			sql += ` AND EXISTS(SELECT 1 FROM main.sessions s WHERE s.account=a.id AND s.digest=$1 AND s.expires>` + dbNow + `)`
			args = []any{l.session}
		} else if l.address != "" {
			sql += ` AND e.address=$1`
			args = []any{l.address}
		} else {
			return account{}, pgx.ErrNoRows
		}
	}
	if lock {
		sql += ` FOR UPDATE OF a`
	}
	var a account
	err := db.QueryRow(ctx, sql, args...).Scan(&a.id, &a.login, &a.name, &a.salt, &a.hash,
		&a.address, &a.verified, &a.personVersion, &a.emailVersion, &a.person, &a.deletion, &a.tokenHash)
	if err != nil {
		return account{}, err
	}
	display, login, ok := authsession.NormalizeName(a.name)
	if a.id == "" || !ok || display != a.name || login != a.login || len(a.salt) != 16 || len(a.hash) != 64 ||
		addressOf(a.address) != a.address {
		clear(a.hash)
		return account{}, pgx.ErrNoRows
	}
	return a, nil
}

func aborted(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && (pg.Code == "40001" || pg.Code == "40P01")
}

// The same settings lock as rolewrite orders a first staff grant with a
// lifecycle change. Password work and simulated delivery stay outside the
// transaction. Only an explicit PostgreSQL abort is safe to retry.
func (s *Store) write(ctx context.Context, op func(pgx.Tx) (Outcome, error)) Outcome {
	for attempt := 0; attempt < 3 && ctx.Err() == nil; attempt++ {
		tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
		if err != nil {
			return busy()
		}
		var revision int64
		err = tx.QueryRow(ctx, `SELECT revision FROM ops.settings WHERE id=1 FOR UPDATE`).Scan(&revision)
		var out Outcome
		if err == nil {
			out, err = op(tx)
		}
		if err == nil && out.Status == 200 && ctx.Err() == nil {
			err = tx.Commit(ctx)
			if err == nil {
				return out
			}
		} else {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			rolled := tx.Rollback(cleanup)
			cancel()
			if rolled != nil || ctx.Err() != nil {
				return busy()
			}
			if err == nil && out.Status >= 400 {
				return out
			}
		}
		if !aborted(err) {
			break
		}
	}
	return busy()
}

// Validate the same principal, credentials, role, mail binding and session
// inside every write attempt. Use a fresh server clock even after lock waits.
func (s *Store) mutate(ctx context.Context, l lookup, prior account, until time.Time, op func(pgx.Tx) (Outcome, error)) Outcome {
	before := s.guard.binding(prior)
	return s.write(ctx, func(tx pgx.Tx) (Outcome, error) {
		a, err := l.read(ctx, tx, true)
		if errors.Is(err, pgx.ErrNoRows) {
			return changed(), nil
		}
		if err != nil {
			return Outcome{}, err
		}
		defer clear(a.hash)
		current := s.guard.binding(a)
		if !hmac.Equal(before[:], current[:]) {
			return changed(), nil
		}
		if !until.IsZero() && !s.now().Before(until) {
			return invalidCode(), nil
		}
		out, err := op(tx)
		if err != nil || out.Status != 200 {
			return out, err
		}
		if !until.IsZero() && !s.now().Before(until) {
			return invalidCode(), nil
		}
		if l.session != "" && !out.SignedOut {
			var active bool
			err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM main.sessions
				WHERE account=$1 AND digest=$2 AND expires>`+dbNow+`)`, a.id, l.session).Scan(&active)
			if err != nil {
				return Outcome{}, err
			}
			if !active {
				return changed(), nil
			}
		}
		return out, nil
	})
}

var errIncomplete = errors.New("member write incomplete")

func one(ctx context.Context, tx pgx.Tx, sql string, args ...any) error {
	tag, err := tx.Exec(ctx, sql, args...)
	if err == nil && tag.RowsAffected() != 1 {
		return errIncomplete
	}
	return err
}

func audit(ctx context.Context, tx pgx.Tx, a account, action, detail string) error {
	return one(ctx, tx, `INSERT INTO ops.audit("actorId",actor,action,target,detail,time)
		VALUES($1,$2,$3,'账号安全',$4,`+dbNow+`)`, a.id, a.name, action, detail)
}

func notify(ctx context.Context, tx pgx.Tx, a account, label, message string) error {
	return one(ctx, tx, `INSERT INTO ops.inbox(owner,kind,label,text,target,sent)
		VALUES($1,'account',$2,$3,'#security',`+dbNow+`)`, a.id, label, message)
}

func revokeRecovery(ctx context.Context, tx pgx.Tx, id string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM ops.member_recovery WHERE owner=$1`, id); err != nil {
		return err
	}
	var remains bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM ops.member_recovery WHERE owner=$1)`, id).Scan(&remains); err != nil {
		return err
	}
	if remains {
		return errIncomplete
	}
	return nil
}

func signOut(ctx context.Context, tx pgx.Tx, id, session string) error {
	if err := revokeRecovery(ctx, tx, id); err != nil {
		return err
	}
	var revoked bool
	err := tx.QueryRow(ctx, `WITH removed AS
		(DELETE FROM main.sessions WHERE account=$1 RETURNING digest,expires)
		SELECT $2::text='' OR EXISTS(SELECT 1 FROM removed WHERE digest=$2 AND expires>`+dbNow+`)`,
		id, session).Scan(&revoked)
	if err != nil {
		return err
	}
	var remains bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM main.sessions WHERE account=$1)`, id).Scan(&remains)
	if err == nil && (!revoked || remains) {
		return errIncomplete
	}
	return err
}
