package authsession

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Store operates on the migrated main/ops schema using an ordinary-member
// role. Staff session grants and account lifecycle changes are separate owners.
type Store struct {
	pool  database
	terms string
}

type database interface {
	rowSource
	BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
}

var _ Backend = (*Store)(nil)

func NewStore(pool *pgxpool.Pool, termsVersion string) (*Store, error) {
	if pool == nil || strings.TrimSpace(termsVersion) == "" || len(termsVersion) > 128 {
		return nil, errors.New("missing database or policy version")
	}
	return &Store{pool: pool, terms: termsVersion}, nil
}

const initialState = `{"saved":[],"recent":[],"resources":["glass","studio"],"preferences":{}}`

func failure(status int, msg string) Outcome { return Outcome{Status: status, Message: msg} }
func unavailable() Outcome                   { return failure(503, "服务暂时不可用，请稍后重试") }
func badCredentials() Outcome                { return failure(401, "用户名或密码不正确") }
func invalidInvite() Outcome                 { return failure(403, "邀请码无效、已过期或名额已用完。") }

func retryable(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && (pg.Code == "40001" || pg.Code == "40P01")
}

// A rejected decision is a rollback even when there is no database error.
// Retry only transactions PostgreSQL has definitively aborted. An uncertain
// commit (for example, a dropped connection) must never replay a write.
func (s *Store) write(ctx context.Context, op func(pgx.Tx) (Outcome, error)) Outcome {
	for attempt := 0; attempt < 3 && ctx.Err() == nil; attempt++ {
		tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
		if err != nil {
			return unavailable()
		}
		out, err := op(tx)
		if err == nil && out.Status == 200 && ctx.Err() == nil {
			err = tx.Commit(ctx)
			if err == nil {
				return out
			}
		} else {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			rollback := tx.Rollback(cleanup)
			cancel()
			if rollback != nil || ctx.Err() != nil {
				return unavailable()
			}
			if err == nil && out.Status >= 400 && out.Status <= 599 {
				return out
			}
		}
		if !retryable(err) {
			break
		}
	}
	return unavailable()
}

type rowSource interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func (s *Store) admission(ctx context.Context, db rowSource, req Request) (string, Outcome, error) {
	var registration int
	var invite bool
	err := db.QueryRow(ctx, `SELECT registration, EXISTS(SELECT 1 FROM ops.invitation_gate WHERE id=1)
  FROM ops.settings WHERE id=1`).Scan(&registration, &invite)
	if err != nil {
		return "", unavailable(), err
	}
	if registration != 1 && !(registration == 0 && invite) {
		return "", failure(403, "本站已暂停注册"), nil
	}
	if req.Consent != s.terms {
		return "", failure(400, "注册前请阅读并确认最新版隐私与版权说明。"), nil
	}
	if registration == 1 {
		return "", Outcome{}, nil
	}
	digest, ok := invitationDigest(req.Invitation)
	if !ok {
		return "", invalidInvite(), nil
	}
	var usable bool
	err = db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ops.invitation_batches
 WHERE digest=$1 AND revoked IS NULL AND used<capacity AND expires>extract(epoch FROM clock_timestamp())*1000)`, digest).Scan(&usable)
	if err != nil {
		return "", unavailable(), err
	}
	if !usable {
		return "", invalidInvite(), nil
	}
	return digest, Outcome{}, nil
}

func inputs(req Request) (string, string, Outcome) {
	name, key, ok := normalizeName(req.Name)
	if !ok {
		return "", "", failure(400, "用户名需为 2 至 32 位，可用汉字、字母、数字及 _ . @ -")
	}
	if !validPassword(req.Password) {
		return "", "", failure(400, "密码需为 8 至 128 个字符，且不能全为空格")
	}
	return name, key, Outcome{}
}

func slowError(err error) Outcome {
	if errors.Is(err, errDeriveTimeout) || errors.Is(err, context.DeadlineExceeded) {
		return failure(504, "请求超时，请稍后重试")
	}
	return unavailable()
}

func (s *Store) Register(ctx context.Context, req Request) Outcome {
	if _, deny, err := s.admission(ctx, s.pool, req); err != nil || deny.Status != 0 {
		return deny
	}
	display, login, deny := inputs(req)
	if deny.Status != 0 {
		return deny
	}
	salt, err := newSalt()
	if err != nil {
		return unavailable()
	}
	hash, err := derive(ctx, req.Password, salt)
	if err != nil {
		return slowError(err)
	}
	defer clear(hash)
	id, err := newID()
	if err != nil {
		return unavailable()
	}
	return s.write(ctx, func(tx pgx.Tx) (Outcome, error) {
		invite, deny, err := s.admission(ctx, tx, req)
		if err != nil || deny.Status != 0 {
			return deny, err
		}
		now := time.Now().UnixMilli()
		tag, err := tx.Exec(ctx, `INSERT INTO main.accounts(id,login,name,salt,password_hash,state)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (login) DO NOTHING`, id, login, display, salt, hash, initialState)
		if err != nil {
			return Outcome{}, err
		}
		if tag.RowsAffected() != 1 {
			return failure(409, "这个用户名已注册，请登录或更换用户名"), nil
		}
		if invite != "" {
			tag, err = tx.Exec(ctx, `UPDATE ops.invitation_batches SET used=used+1
   WHERE digest=$1 AND revoked IS NULL AND used<capacity AND expires>extract(epoch FROM clock_timestamp())*1000`, invite)
			if err != nil {
				return Outcome{}, err
			}
			if tag.RowsAffected() != 1 {
				return invalidInvite(), nil
			}
		}
		if _, err = tx.Exec(ctx, `INSERT INTO ops.consents(owner,version,agreed) VALUES($1,$2,$3)`, id, s.terms, now); err != nil {
			return Outcome{}, err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO ops.people(id,created,"lastLogin") VALUES($1,$2,$2)`, id, now); err != nil {
			return Outcome{}, err
		}
		return issue(ctx, tx, req.Token, id, display, []byte(initialState))
	})
}

const eligible = ` NOT EXISTS (SELECT 1 FROM ops.staff_access st WHERE st.account=a.id)
 AND NOT EXISTS (SELECT 1 FROM ops.deletion_requests d WHERE d.owner=a.id)
 AND NOT EXISTS (SELECT 1 FROM ops.people p WHERE p.id=a.id AND p.role<>'user')`

func (s *Store) Login(ctx context.Context, req Request) Outcome {
	_, login, deny := inputs(req)
	if deny.Status != 0 {
		return deny
	}
	var id string
	var salt, stored []byte
	err := s.pool.QueryRow(ctx, `SELECT a.id,a.salt,a.password_hash FROM main.accounts a WHERE a.login=$1 AND`+eligible, login).Scan(&id, &salt, &stored)
	missing := errors.Is(err, pgx.ErrNoRows)
	if missing {
		salt, err = newSalt()
		stored = make([]byte, 64)
	}
	if err != nil || len(salt) != 16 || len(stored) != 64 {
		return unavailable()
	}
	defer clear(stored)
	hash, err := derive(ctx, req.Password, salt)
	if err != nil {
		return slowError(err)
	}
	defer clear(hash)
	if subtle.ConstantTimeCompare(hash, stored) != 1 || missing {
		return badCredentials()
	}
	// Password work happens outside the transaction. Check both credentials and
	// eligibility again inside it before creating a session.
	return s.write(ctx, func(tx pgx.Tx) (Outcome, error) {
		var state, currentSalt, currentHash []byte
		var disabled bool
		var name string
		err := tx.QueryRow(ctx, `SELECT a.name,a.salt,a.password_hash,a.state,EXISTS(
    SELECT 1 FROM ops.people p WHERE p.id=a.id AND p.disabled<>0)
    FROM main.accounts a WHERE a.id=$1 AND a.login=$2 AND`+eligible, id, login).
			Scan(&name, &currentSalt, &currentHash, &state, &disabled)
		if errors.Is(err, pgx.ErrNoRows) {
			return badCredentials(), nil
		}
		if err != nil {
			return Outcome{}, err
		}
		defer clear(currentHash)
		display, key, ok := normalizeName(name)
		if !ok || key != login || display != name || subtle.ConstantTimeCompare(currentSalt, salt) != 1 ||
			subtle.ConstantTimeCompare(currentHash, hash) != 1 {
			return badCredentials(), nil
		}
		if disabled {
			return failure(403, "该账号已停用"), nil
		}
		tag, err := tx.Exec(ctx, `INSERT INTO ops.people(id,"lastLogin") VALUES($1,$2)
   ON CONFLICT(id) DO UPDATE SET "lastLogin"=$2 WHERE ops.people.role='user' AND ops.people.disabled=0`, id, time.Now().UnixMilli())
		if err != nil {
			return Outcome{}, err
		}
		if tag.RowsAffected() != 1 {
			return failure(403, "该账号已停用"), nil
		}
		return issue(ctx, tx, req.Token, id, name, state)
	})
}

func member(id, name string, raw []byte) Outcome {
	// Never return private desk metadata, credentials, or future internal fields.
	var fields map[string]json.RawMessage
	if id == "" || name == "" || json.Unmarshal(raw, &fields) != nil || fields == nil {
		return unavailable()
	}
	state := make(map[string]any, 4)
	for _, k := range []string{"saved", "recent", "resources"} {
		values, ok := identifiers(fields[k])
		if !ok {
			return unavailable()
		}
		state[k] = values
	}
	// Mirror the site's preference switches. A future internal field must not
	// be forwarded just because it happens to live under preferences.
	var prefs map[string]json.RawMessage
	if json.Unmarshal(fields["preferences"], &prefs) != nil || prefs == nil {
		return unavailable()
	}
	safe := make(map[string]any)
	for _, key := range []string{"dark", "compact", "pinned", "expanded", "banner", "discover", "seen", "hidden"} {
		if value, found := prefs[key]; found {
			if string(value) != "true" && string(value) != "false" {
				return unavailable()
			}
			safe[key] = string(value) == "true"
		}
	}
	if order, found := prefs["order"]; found {
		values, ok := identifiers(order)
		if !ok {
			return unavailable()
		}
		safe["order"] = values
	}
	state["preferences"] = safe
	body, err := json.Marshal(state)
	if err != nil {
		return unavailable()
	}
	return Outcome{Status: 200, User: &User{ID: id, Name: name, Roles: []string{}, Permissions: []string{}}, State: body}
}

func identifiers(raw json.RawMessage) ([]string, bool) {
	var values []string
	if json.Unmarshal(raw, &values) != nil || values == nil {
		return nil, false
	}
	for _, value := range values {
		if value == "" {
			return nil, false
		}
	}
	return values, true
}

func issue(ctx context.Context, tx pgx.Tx, old, id, name string, state []byte) (Outcome, error) {
	out := member(id, name, state)
	if out.Status != 200 {
		return out, nil
	}
	token, err := newToken()
	if err != nil {
		return Outcome{}, err
	}
	if old != "" {
		if _, err = tx.Exec(ctx, `DELETE FROM main.sessions WHERE digest=$1`, sessionDigest(old)); err != nil {
			return Outcome{}, err
		}
	}
	if _, err = tx.Exec(ctx, `INSERT INTO main.sessions(digest,expires,account) VALUES($1,$2,$3)`,
		sessionDigest(token), time.Now().Add(sessionAge).UnixMilli(), id); err != nil {
		return Outcome{}, err
	}
	out.Token = token
	return out, nil
}

func (s *Store) Me(ctx context.Context, req Request) Outcome {
	guest := Outcome{Status: 200}
	if req.Token == "" {
		return guest
	}
	var id, name string
	var raw []byte
	err := s.pool.QueryRow(ctx, `SELECT a.id,a.name,a.state FROM main.accounts a
 JOIN main.sessions s ON a.id=s.account WHERE s.digest=$1 AND s.expires>$2 AND
 NOT EXISTS(SELECT 1 FROM ops.people p WHERE p.id=a.id AND p.disabled<>0) AND`+eligible,
		sessionDigest(req.Token), time.Now().UnixMilli()).Scan(&id, &name, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return guest
	}
	if err != nil {
		return unavailable()
	}
	return member(id, name, raw)
}

func (s *Store) Logout(ctx context.Context, req Request) Outcome {
	if req.Token == "" {
		return Outcome{Status: 200}
	}
	return s.write(ctx, func(tx pgx.Tx) (Outcome, error) {
		var account string
		var expires int64
		err := tx.QueryRow(ctx, `DELETE FROM main.sessions WHERE digest=$1 RETURNING account,expires`,
			sessionDigest(req.Token)).Scan(&account, &expires)
		if errors.Is(err, pgx.ErrNoRows) {
			return Outcome{Status: 200}, nil
		}
		if err != nil {
			return Outcome{}, err
		}
		if expires > time.Now().UnixMilli() && req.Expected != account {
			return failure(409, "当前账号已改变，请刷新页面"), nil
		}
		return Outcome{Status: 200}, nil
	})
}
