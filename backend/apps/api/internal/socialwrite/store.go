// Package socialwrite compares the social lifecycle with the original service
// in an isolated migration 001 database. No server registers these operations.
package socialwrite

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Token and Expected come from the cookie and X-Swan-Account, independently
// of the operation body. An empty cookie is valid only for a creator lookup.
type Request struct {
	Token, Expected string `json:"-"`
	Action, Handle  string
	Follow          *bool
	ID              *int64
	Profile         *ProfilePatch
}

type Outcome struct {
	Status int
	Body   any
}

func ok(v any) Outcome { return Outcome{200, v} }
func deny(status int, reason string) Outcome {
	return Outcome{status, map[string]string{"error": reason}}
}
func busy() Outcome     { return deny(503, "服务暂时不可用，请稍后重试。") }
func expired() Outcome  { return deny(401, "登录已过期，请重新登录") }
func switched() Outcome { return deny(409, "当前账号已改变，请刷新工作台") }
func missing() Outcome  { return deny(404, "创作者未公开主页或已停用。") }

type database interface {
	BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
}

const milliseconds = `floor(extract(epoch FROM clock_timestamp())*1000)::bigint`

// A fresh statement before commit also catches a delete/reinsert or a
// disable/enable under the original account ID during a lock wait.
type principal struct{ id, session, person string }

func viewer(ctx context.Context, tx pgx.Tx, token string) (principal, error) {
	if token == "" {
		return principal{}, nil
	}
	sum := sha256.Sum256([]byte(token))
	var who principal
	err := tx.QueryRow(ctx, `SELECT s.account,s.xmin::text,coalesce(p.xmin::text,'')
		FROM main.sessions s JOIN main.accounts a ON a.id=s.account
		LEFT JOIN ops.people p ON p.id=a.id
		WHERE s.digest=$1 AND s.expires>`+milliseconds+` AND coalesce(p.disabled,0)=0
		AND NOT EXISTS(SELECT 1 FROM ops.deletion_requests d WHERE d.owner=s.account)`,
		hex.EncodeToString(sum[:])).Scan(&who.id, &who.session, &who.person)
	if errors.Is(err, pgx.ErrNoRows) {
		return principal{}, nil
	}
	return who, err
}

func (r Request) write() bool {
	return r.Action != "creator" && r.Action != "network" && r.Action != "inbox"
}

func (r Request) authorize(actor string) Outcome {
	if r.Action != "creator" {
		if actor == "" {
			return expired()
		}
		if r.write() && actor != r.Expected {
			return switched()
		}
	}
	return Outcome{}
}

// Apply accepts only a pool for the restricted pilot identity. Commit
// failures discard the response. A caller must reconcile an unknown commit
// before retrying a profile change, which advances the site revision.
func Apply(ctx context.Context, db *pgxpool.Pool, r Request) Outcome {
	if db == nil {
		return busy()
	}
	return apply(ctx, db, r)
}

func apply(ctx context.Context, db database, r Request) Outcome {
	if ctx.Err() != nil {
		return busy()
	}
	tx, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return busy()
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		_ = tx.Rollback(cleanup)
	}()
	// Share the existing pilot writer order. Reads hold a compatible share
	// lock while constructing the profile and its related lists.
	lock := `SELECT revision FROM ops.settings WHERE id=1 FOR SHARE`
	if r.write() {
		lock = `SELECT revision FROM ops.settings WHERE id=1 FOR UPDATE`
	}
	var revision int64
	if tx.QueryRow(ctx, lock).Scan(&revision) != nil {
		return busy()
	}
	first, err := viewer(ctx, tx, r.Token)
	if err != nil {
		return busy()
	}
	if refused := r.authorize(first.id); refused.Status != 0 {
		return refused
	}
	out, err := r.execute(ctx, tx, first.id)
	if err != nil {
		return busy()
	}
	if out.Status != 200 {
		return out
	}
	last, err := viewer(ctx, tx, r.Token)
	if err != nil {
		return busy()
	}
	if first != last {
		if last.id == "" {
			return expired()
		}
		return switched()
	}
	if ctx.Err() != nil || tx.Commit(ctx) != nil {
		return busy()
	}
	return out
}

func (r Request) execute(ctx context.Context, tx pgx.Tx, actor string) (Outcome, error) {
	switch r.Action {
	case "creator", "follow":
		return r.creator(ctx, tx, actor)
	case "profile", "network":
		return r.network(ctx, tx, actor)
	case "inbox", "read", "readAll", "delete":
		return r.messages(ctx, tx, actor)
	default:
		return deny(400, "不支持的消息操作。"), nil
	}
}

var incomplete = errors.New("incomplete social mutation")

func one(ctx context.Context, tx pgx.Tx, sql string, args ...any) error {
	tag, err := tx.Exec(ctx, sql, args...)
	if err == nil && tag.RowsAffected() != 1 {
		return incomplete
	}
	return err
}
