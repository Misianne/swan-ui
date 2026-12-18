package memberlife

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"time"

	"github.com/jackc/pgx/v5"
)

func cannotClose() Outcome {
	return fail(409, "暂时不能预约注销，请先处理未完成的订单、结算、审核或工单。")
}

// Match member-life.mjs against migration 001, including refund holds, debt,
// creator review queues and third-party cases or reports about owned works.
func closureBlocked(ctx context.Context, db reader, id string) (bool, error) {
	var blocked bool
	err := db.QueryRow(ctx, `WITH owned AS (SELECT id FROM ops.works WHERE owner=$1),
		earnings AS (
			SELECT coalesce(sum(o.cut::numeric - coalesce(e."refundCut",0)
				- CASE WHEN o.state='refunding' THEN coalesce(e."requestedCut",0) ELSE 0 END),0) AS amount
			FROM ops.orders o LEFT JOIN ops.market_orders_extra e ON e."orderId"=o.id
			WHERE o.seller=$1 AND o.state IN ('paid','refunding')
		), payments AS (
			SELECT coalesce(sum(amount),0) AS amount FROM ops.settlements WHERE seller=$1 AND state<>'rejected'
		)
		SELECT EXISTS(SELECT 1 FROM ops.orders WHERE (buyer=$1 AND state IN ('pending','refunding'))
				OR (seller=$1 AND state='refunding'))
			OR EXISTS(SELECT 1 FROM ops.settlements WHERE seller=$1 AND state NOT IN ('done','rejected'))
			OR (SELECT amount FROM earnings)<>(SELECT amount FROM payments)
			OR EXISTS(SELECT 1 FROM ops.works WHERE owner=$1 AND status='pending')
			OR EXISTS(SELECT 1 FROM ops.badges WHERE owner=$1 AND status='pending')
			OR EXISTS(SELECT 1 FROM ops.challenge_entries WHERE owner=$1 AND state='pending')
			OR EXISTS(SELECT 1 FROM ops.public_collections WHERE owner=$1 AND state='pending')
			OR EXISTS(SELECT 1 FROM ops.cases WHERE closed IS NULL AND (owner=$1 OR reviewer=$1 OR work IN (SELECT id FROM owned)))
			OR EXISTS(SELECT 1 FROM ops.reports WHERE closed IS NULL AND (reporter=$1 OR work IN (SELECT id FROM owned)))`,
		id).Scan(&blocked)
	return blocked, err
}

func (s *Store) close(ctx context.Context, l lookup, a account, r Request) Outcome {
	if !r.Understood || r.Confirm != a.name {
		return fail(400, "请核对用户名并确认注销后果。")
	}
	var until time.Time
	if a.address != "" {
		var valid bool
		until, valid = s.consume("close", a.address, a.id, r.Code, a)
		if !valid {
			return invalidCode()
		}
	}
	var token [32]byte
	var deletion [16]byte
	var disabledHash [64]byte
	if _, err := rand.Read(token[:]); err != nil {
		return busy()
	}
	if _, err := rand.Read(deletion[:]); err != nil {
		return busy()
	}
	if _, err := rand.Read(disabledHash[:]); err != nil {
		return busy()
	}
	cancel := base64.RawURLEncoding.EncodeToString(token[:])
	digest := cancelDigest(cancel)
	out := s.mutate(ctx, l, a, until, func(tx pgx.Tx) (Outcome, error) {
		blocked, err := closureBlocked(ctx, tx, a.id)
		if err != nil {
			return Outcome{}, err
		}
		if blocked {
			return cannotClose(), nil
		}
		var due int64
		err = tx.QueryRow(ctx, `WITH stamp AS (SELECT `+dbNow+` AS ms)
			INSERT INTO ops.deletion_requests
				(owner,deletion,requested,due,token_hash,login,name,role,person_existed,previous_disabled)
			SELECT $1,$2,ms,ms+86400000,$3,$4,$5,'user',CASE WHEN $6 THEN 1 ELSE 0 END,0
			FROM stamp RETURNING due`, a.id, hex.EncodeToString(deletion[:]), digest, a.login, a.name, a.person).Scan(&due)
		if err != nil {
			return Outcome{}, err
		}
		if err = one(ctx, tx, `INSERT INTO ops.deletion_secrets(owner,password_hash) VALUES($1,$2)`, a.id, a.hash); err != nil {
			return Outcome{}, err
		}
		// Keep the original login reserved throughout the grace period.
		if err = one(ctx, tx, `UPDATE main.accounts SET password_hash=$2 WHERE id=$1`, a.id, disabledHash[:]); err != nil {
			return Outcome{}, err
		}
		if a.person {
			err = one(ctx, tx, `UPDATE ops.people SET disabled=1 WHERE id=$1 AND role='user' AND disabled=0`, a.id)
		} else {
			err = one(ctx, tx, `INSERT INTO ops.people(id,disabled) VALUES($1,1)`, a.id)
		}
		if err != nil {
			return Outcome{}, err
		}
		if err = one(ctx, tx, `UPDATE ops.settings SET revision=revision+1 WHERE id=1`); err != nil {
			return Outcome{}, err
		}
		if err = audit(ctx, tx, a, "预约注销账号", "24 小时冷静期，期间可撤销"); err != nil {
			return Outcome{}, err
		}
		pending := &Pending{DueAt: due, GraceHours: 24, CancelToken: cancel}
		return Outcome{Status: 200, OK: true, SignedOut: true, Pending: pending}, signOut(ctx, tx, a.id, l.session)
	})
	if out.Status == 200 {
		s.invalidate(a.id)
	}
	return out
}

// Expired requests remain disabled for the separate data erasure process.
// The last statement guards the deadline again, including time spent waiting
// for locks or writing the inbox. No old session is reinstated.
func (s *Store) restore(ctx context.Context, l lookup, a account, until time.Time) Outcome {
	out := s.mutate(ctx, l, a, until, func(tx pgx.Tx) (Outcome, error) {
		err := one(ctx, tx, `UPDATE main.accounts a SET password_hash=s.password_hash
			FROM ops.deletion_secrets s WHERE a.id=$1 AND s.owner=a.id AND octet_length(s.password_hash)=64`, a.id)
		if err != nil {
			return Outcome{}, err
		}
		if a.person {
			err = one(ctx, tx, `UPDATE ops.people SET disabled=0 WHERE id=$1 AND role='user' AND disabled=1`, a.id)
		} else {
			err = one(ctx, tx, `DELETE FROM ops.people WHERE id=$1 AND role='user' AND disabled=1`, a.id)
		}
		if err != nil {
			return Outcome{}, err
		}
		if err = one(ctx, tx, `DELETE FROM ops.deletion_secrets WHERE owner=$1`, a.id); err != nil {
			return Outcome{}, err
		}
		if err = one(ctx, tx, `UPDATE ops.settings SET revision=revision+1 WHERE id=1`); err != nil {
			return Outcome{}, err
		}
		if err = signOut(ctx, tx, a.id, ""); err != nil {
			return Outcome{}, err
		}
		if err = audit(ctx, tx, a, "取消注销账号", "冷静期内恢复"); err != nil {
			return Outcome{}, err
		}
		if err = notify(ctx, tx, a, "注销已撤销", "账号已恢复，请重新登录。"); err != nil {
			return Outcome{}, err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM ops.deletion_requests
			WHERE owner=$1 AND deletion=$2 AND token_hash=$3 AND `+withinGrace, a.id, a.deletion, a.tokenHash)
		if err != nil {
			return Outcome{}, err
		}
		if tag.RowsAffected() != 1 {
			return invalidCancel(), nil
		}
		return Outcome{Status: 200, OK: true, Restored: true, Name: a.name}, nil
	})
	if out.Status == 200 {
		s.invalidate(a.id)
	}
	return out
}
