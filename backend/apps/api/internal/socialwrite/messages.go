package socialwrite

import (
	"context"

	"github.com/jackc/pgx/v5"
)

const maxSafeInteger = 1<<53 - 1

type message struct {
	ID     int64  `json:"id"`
	Kind   string `json:"kind"`
	Label  string `json:"label"`
	Text   string `json:"text"`
	Sent   int64  `json:"sent"`
	Opened *int64 `json:"opened"`
	Target string `json:"target"`
}

func validID(id *int64) bool {
	return id != nil && *id >= -maxSafeInteger && *id <= maxSafeInteger
}

// A missing or foreign ID is a successful no-op in creator-network.mjs.
// The count covers all unopened messages, even on a legacy oversized inbox.
func (r Request) messages(ctx context.Context, tx pgx.Tx, actor string) (Outcome, error) {
	var err error
	switch r.Action {
	case "readAll":
		_, err = tx.Exec(ctx, `UPDATE ops.inbox SET opened=`+milliseconds+` WHERE owner=$1 AND opened IS NULL`, actor)
	case "read", "delete":
		if !validID(r.ID) {
			return deny(400, "消息编号有误。"), nil
		}
		if r.Action == "read" {
			_, err = tx.Exec(ctx, `UPDATE ops.inbox SET opened=`+milliseconds+` WHERE owner=$1 AND id=$2 AND opened IS NULL`, actor, *r.ID)
		} else {
			_, err = tx.Exec(ctx, `DELETE FROM ops.inbox WHERE owner=$1 AND id=$2`, actor, *r.ID)
		}
	}
	if err != nil {
		return Outcome{}, err
	}
	var unread int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM ops.inbox WHERE owner=$1 AND opened IS NULL`, actor).Scan(&unread); err != nil {
		return Outcome{}, err
	}
	rows, err := tx.Query(ctx, `SELECT id,kind,label,text,sent,opened,target FROM ops.inbox WHERE owner=$1 ORDER BY id DESC LIMIT 300`, actor)
	if err != nil {
		return Outcome{}, err
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[message])
	return ok(map[string]any{"unread": unread, "items": items}), err
}

func notice(actor person) (string, string) {
	if actor.visible("") {
		return actor.Nickname + " 关注了你。", "/community?author=" + actor.Handle
	}
	return "一位读者关注了你。", "#network"
}

func follow(ctx context.Context, tx pgx.Tx, actor, target string, on bool) (Outcome, error) {
	if !on {
		_, err := tx.Exec(ctx, `DELETE FROM ops.follows WHERE follower=$1 AND target=$2`, actor, target)
		return Outcome{}, err
	}
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM ops.follows WHERE follower=$1`, actor).Scan(&n); err != nil {
		return Outcome{}, err
	}
	// The original checks the cap before attempting the idempotent insert.
	if n >= 500 {
		return deny(400, "关注数量已达 500 人。"), nil
	}
	tag, err := tx.Exec(ctx, `INSERT INTO ops.follows(follower,target,since) VALUES($1,$2,`+milliseconds+`)
		ON CONFLICT(follower,target) DO NOTHING`, actor, target)
	if err != nil || tag.RowsAffected() == 0 {
		return Outcome{}, err
	}
	// Unfollowing does not reset the 24-hour window. Exactly one day later
	// the same pair can produce another notification.
	tag, err = tx.Exec(ctx, `INSERT INTO ops.social_notices(target,actor,kind,sent)
		VALUES($1,$2,'follow',`+milliseconds+`)
		ON CONFLICT(target,actor,kind) DO UPDATE SET sent=excluded.sent
		WHERE ops.social_notices.sent<=excluded.sent-86400000`, target, actor)
	if err != nil || tag.RowsAffected() == 0 {
		return Outcome{}, err
	}
	sender, err := byOwner(ctx, tx, actor)
	if err != nil || sender.Owner == "" {
		return Outcome{}, incomplete
	}
	text, dest := notice(sender)
	// The limited identity can only insert this notification for the
	// recipient. The fixture's insert trigger enforces the 300-row cap
	// without giving the sender access to any recipient messages.
	return Outcome{}, one(ctx, tx, `INSERT INTO ops.inbox(owner,kind,label,text,target,sent)
		VALUES($1,'follow','有新关注',$2,$3,`+milliseconds+`)`, target, text, dest)
}
