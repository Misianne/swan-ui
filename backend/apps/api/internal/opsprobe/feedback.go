// Package opsprobe exercises a bounded feedback transaction on the disposable
// migration-001 fixture. It has no registration or application entry point.
package opsprobe

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type request struct {
	Digest   string
	Account  string
	Action   string
	Revision int64
}

// The fixture fixes the thread and reply. It never accepts user text or a
// caller-selected target. Broader feedback actions still belong to Node.
const reply = "已复核并记录。"

type actor struct{ id, name string }

func principal(ctx context.Context, tx pgx.Tx, r request) (actor, int) {
	var a actor
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT id,name,allowed FROM ops.feedback_principal($1)`,
		r.Digest).Scan(&a.id, &a.name, &allowed)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return actor{}, 401
	case err != nil:
		return actor{}, 503
	case a.id != r.Account:
		return actor{}, 409
	case !allowed:
		return actor{}, 403
	}
	return a, 200
}

func handle(ctx context.Context, db *pgxpool.Pool, r request) int {
	if r.Action != "claim" && r.Action != "reply" {
		return 400
	}
	tx, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 503
	}
	defer tx.Rollback(ctx)
	// Rolewrite takes the exclusive lock on this same singleton. Serialize
	// changes to one thread without blocking transactions on the other rows.
	var settings int64
	if tx.QueryRow(ctx, "SELECT ops.feedback_lock()").Scan(&settings) != nil {
		return 503
	}
	a, status := principal(ctx, tx, r)
	if status != 200 {
		return status
	}
	var owner, title, state, handler string
	var revision, now int64
	err = tx.QueryRow(ctx, `SELECT owner,title,status,coalesce(assigned,''),revision
		FROM ops.feedback WHERE id='thread' FOR UPDATE`).Scan(&owner, &title, &state, &handler, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return 404
	}
	if err != nil {
		return 503
	}
	if revision != r.Revision {
		return 409
	}
	if owner == a.id {
		return 403
	}
	if err := tx.QueryRow(ctx, `SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint`).Scan(&now); err != nil {
		return 503
	}
	// This trial covers an unassigned open thread, then its assigned reply.
	// A departed handler, a full inbox or a long thread needs the wider
	// reassignment/retention protocol before it can enter the candidate.
	next, label := "active", "接手反馈"
	if r.Action == "claim" {
		if handler != "" || state != "open" {
			return 409
		}
	} else {
		if handler != a.id || state != "active" {
			return 409
		}
		next, label = "replied", "收到运营回复"
		var eligible bool
		err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM ops.feedback_notes WHERE thread='thread')<100
			AND (SELECT count(*) FROM ops.inbox WHERE owner=$1)<300`, owner).Scan(&eligible)
		if err != nil || !eligible {
			return 503
		}
	}
	write := func(sql string, params ...any) bool {
		tag, e := tx.Exec(ctx, sql, params...)
		return e == nil && tag.RowsAffected() == 1
	}
	if !write(`UPDATE ops.feedback SET assigned=$1, status=$2, updated=$3,
		waiting=CASE WHEN $2='active' THEN coalesce(waiting,$3) ELSE NULL END, revision=revision+1
		WHERE id='thread' AND revision=$4`, a.id, next, now, revision) {
		return 503
	}
	if r.Action == "reply" {
		if !write(`INSERT INTO ops.feedback_notes(thread,staff,message,sent) VALUES('thread',1,$1,$2)`, reply, now) ||
			!write(`INSERT INTO ops.inbox(owner,kind,label,text,target,sent) VALUES($1,'feedback',$2,$3,'#feedback=thread',$4)`,
				owner, label, title, now) {
			return 503
		}
	}
	if !write(`INSERT INTO ops.audit("actorId",actor,action,target,detail,time) VALUES($1,$2,$3,'thread','',$4)`,
		a.id, a.name, label, now) {
		return 503
	}
	// A standalone session revocation may commit while the audit write waits.
	current, status := principal(ctx, tx, r)
	if status != 200 {
		return status
	}
	if current != a {
		return 403
	}
	if tx.Commit(ctx) != nil {
		return 503
	}
	return 200
}
