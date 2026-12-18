package studiowrite

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type identity struct {
	id, name, stamp string
}

func authenticate(ctx context.Context, tx pgx.Tx, session Session) (identity, error) {
	var a identity
	err := tx.QueryRow(ctx, `SELECT a.id,a.name,concat_ws('/',a.xmin,s.xmin,p.xmin)
        FROM main.sessions s JOIN main.accounts a ON a.id=s.account
        LEFT JOIN ops.people p ON p.id=a.id
        WHERE s.digest=$1 AND s.expires>floor(extract(epoch FROM clock_timestamp())*1000)::bigint
          AND coalesce(p.disabled,0)=0 AND NOT EXISTS(SELECT FROM ops.deletion_requests d WHERE d.owner=a.id)`,
		session.Digest).Scan(&a.id, &a.name, &a.stamp)
	if errors.Is(err, pgx.ErrNoRows) {
		return identity{}, ErrUnauthenticated
	}
	if err != nil {
		return identity{}, err
	}
	if a.id != session.Expected {
		return identity{}, ErrConflict
	}
	return a, nil
}

func retryable(err error) bool {
	var e *pgconn.PgError
	return errors.As(err, &e) && (e.Code == "40001" || e.Code == "40P01")
}

// Every operation uses a fresh snapshot after any lock wait. Retry only
// explicit PostgreSQL aborts. Never replay an ambiguous commit or leak
// partially read data or driver diagnostics.
func withSession[T any](ctx context.Context, db *pgxpool.Pool, s Session, write bool, op func(pgx.Tx, identity) (T, error)) (T, error) {
	var zero T
	if !sessionDigest.MatchString(s.Digest) {
		return zero, ErrUnauthenticated
	}
	if !accountID.MatchString(s.Expected) {
		return zero, ErrInvalid
	}
	opts := pgx.TxOptions{IsoLevel: pgx.ReadCommitted, AccessMode: pgx.ReadOnly}
	if write {
		opts.AccessMode = pgx.ReadWrite
	}
	for i := 0; i < 3 && db != nil && ctx.Err() == nil; i++ {
		var out T
		err := pgx.BeginTxFunc(ctx, db, opts, func(tx pgx.Tx) error {
			initial, err := authenticate(ctx, tx, s)
			if err != nil {
				return err
			}
			if write {
				// Serialize creation, owner quotas and daily audit counts
				// without giving authors UPDATE on accounts or site settings.
				if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "studio/"+initial.id); err != nil {
					return err
				}
			}
			out, err = op(tx, initial)
			if err != nil {
				return err
			}
			current, err := authenticate(ctx, tx, s)
			if err != nil {
				return err
			}
			if initial != current {
				return ErrConflict
			}
			return ctx.Err()
		})
		if err == nil {
			return out, nil
		}
		switch err {
		case ErrUnauthenticated, ErrForbidden, ErrConflict, ErrNotFound, ErrLimit, ErrInvalid:
			return zero, err
		}
		if !retryable(err) {
			break
		}
	}
	return zero, ErrUnavailable
}

func load(ctx context.Context, tx pgx.Tx, owner, id string, lock bool) (Draft, error) {
	var d Draft
	if !workID.MatchString(id) {
		return d, ErrNotFound
	}
	sql := `SELECT w.id,w.status,w.version,w.updated,w.creator,w.reason,w.summary::text,w.code,
        w.cover IS NOT NULL,a.digest FROM ops.works w LEFT JOIN ops.studio_art a ON a.id=w.id
        WHERE w.id=$1 AND w.owner=$2`
	if lock {
		sql += " FOR UPDATE OF w"
	}
	var summary string
	var digest *string
	err := tx.QueryRow(ctx, sql, id, owner).Scan(&d.ID, &d.Status, &d.Version, &d.Updated, &d.Creator, &d.Reason, &summary, &d.Code, &d.Picture, &digest)
	if errors.Is(err, pgx.ErrNoRows) {
		return Draft{}, ErrNotFound
	}
	if err != nil {
		return Draft{}, err
	}
	if json.Unmarshal([]byte(summary), &d.Work) != nil || !d.Work.supported() {
		return Draft{}, ErrForbidden
	}
	if d.Version < 1 || d.Version > maxSafe || !validCode(d.Code, false) {
		return Draft{}, ErrUnavailable
	}
	if d.Picture && digest != nil {
		d.CoverStatus = "stale"
		hash := sha256.Sum256([]byte(d.Code))
		if *digest == hex.EncodeToString(hash[:]) {
			d.CoverStatus = "preview"
		}
	}
	return d, nil
}

func Read(ctx context.Context, db *pgxpool.Pool, s Session, id string) (Draft, error) {
	return withSession(ctx, db, s, false, func(tx pgx.Tx, a identity) (Draft, error) { return load(ctx, tx, a.id, id, false) })
}

func History(ctx context.Context, db *pgxpool.Pool, s Session, id string) ([]Revision, error) {
	return withSession(ctx, db, s, false, func(tx pgx.Tx, a identity) ([]Revision, error) {
		if _, err := load(ctx, tx, a.id, id, false); err != nil {
			return nil, err
		}
		rows, err := tx.Query(ctx, `SELECT h.version,h.updated,h.format FROM ops.studio_history h JOIN ops.works w ON w.id=h.id
            WHERE w.id=$1 AND w.owner=$2 ORDER BY h.version DESC LIMIT 10`, id, a.id)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		return pgx.CollectRows(rows, pgx.RowToStructByPos[Revision])
	})
}

func priorCode(ctx context.Context, tx pgx.Tx, owner, id string, rev int64) (string, error) {
	var code, format string
	err := tx.QueryRow(ctx, `SELECT h.code,h.format FROM ops.studio_history h JOIN ops.works w ON w.id=h.id
        WHERE w.id=$1 AND w.owner=$2 AND h.version=$3`, id, owner, rev).Scan(&code, &format)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if format != "code" || !validCode(code, false) {
		return "", ErrForbidden
	}
	return code, nil
}

func ReadRevision(ctx context.Context, db *pgxpool.Pool, s Session, id string, revision int64) (string, error) {
	return withSession(ctx, db, s, false, func(tx pgx.Tx, a identity) (string, error) {
		if _, err := load(ctx, tx, a.id, id, false); err != nil {
			return "", err
		}
		if revision < 1 || revision > maxSafe {
			return "", ErrNotFound
		}
		return priorCode(ctx, tx, a.id, id, revision)
	})
}

// PublicCode checks the exact edition at delivery. The guest's barrier
// view can never select drafts, history, paid or reference-only code.
func PublicCode(ctx context.Context, db *pgxpool.Pool, id string, edition int64, ai bool) (string, error) {
	if !workID.MatchString(id) || edition < 1 || edition > maxSafe {
		return "", ErrNotFound
	}
	if db == nil || ctx.Err() != nil {
		return "", ErrUnavailable
	}
	var code string
	err := db.QueryRow(ctx, `SELECT code FROM ops.studio_public_code
        WHERE id=$1 AND published=$2 AND (NOT $3::boolean OR ai)`, id, edition, ai).Scan(&code)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil || ctx.Err() != nil || !validCode(code, true) {
		return "", ErrUnavailable
	}
	return code, nil
}
