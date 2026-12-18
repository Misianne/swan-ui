package studiowrite

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func identifier() string {
	var key [10]byte
	rand.Read(key[:])
	return hex.EncodeToString(key[:])
}

// Restore is the editor's history-read followed by a versioned draft save,
// in one transaction. No action in this package can write an edition.
func Change(ctx context.Context, db *pgxpool.Pool, s Session, e Edit) (Result, error) {
	return withSession(ctx, db, s, true, func(tx pgx.Tx, a identity) (Result, error) {
		var d Draft
		var err error
		if e.ID != "" {
			d, err = load(ctx, tx, a.id, e.ID, true)
			if err != nil {
				return Result{}, err
			}
			if d.Version != e.Version || d.Version >= maxSafe {
				return Result{}, ErrConflict
			}
		} else if e.Version != 0 || e.Action != "save" {
			return Result{}, ErrInvalid
		}
		var now int64
		if err = tx.QueryRow(ctx, `SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint`).Scan(&now); err != nil {
			return Result{}, err
		}
		if e.Action == "withdraw" {
			if d.Status != "pending" {
				return Result{}, ErrConflict
			}
			return withdraw(ctx, tx, a, d, now)
		}
		if d.Status == "pending" {
			return Result{}, ErrConflict
		}
		// Keep the request immutable across transaction retries.
		work, code := e.Work, e.Code
		switch e.Action {
		case "restore":
			if e.Revision < 1 || e.Revision >= d.Version {
				return Result{}, ErrNotFound
			}
			code, err = priorCode(ctx, tx, a.id, d.ID, e.Revision)
			if err != nil {
				return Result{}, err
			}
			work = d.Work
		case "save", "submit":
		default:
			return Result{}, ErrInvalid
		}
		submit := e.Action == "submit"
		work, err = work.normalized(code, submit, e.Rights, d.Picture)
		if err != nil {
			return Result{}, err
		}
		if d.ID == "" || submit {
			if err = limits(ctx, tx, a.id, now, submit); err != nil {
				return Result{}, err
			}
		}
		if submit {
			if err = allowed(ctx, tx, a.id, d.ID, &work, e.ParentEdition); err != nil {
				return Result{}, err
			}
		}
		if err = remember(ctx, tx, d, code); err != nil {
			return Result{}, err
		}
		result, err := persist(ctx, tx, a, d, work, code, submit, now)
		if err != nil {
			return Result{}, err
		}
		if submit {
			note := result.ID + " · 已确认发布权 · " + work.License
			if work.AI {
				note += " · 允许 AI 接入"
			}
			if err = audit(ctx, tx, a, "提交审核", work.Title, note, now); err != nil {
				return Result{}, err
			}
			// The policy or parent could change while the audit insert waits.
			if err = allowed(ctx, tx, a.id, d.ID, &work, e.ParentEdition); err != nil {
				return Result{}, err
			}
		}
		return result, nil
	})
}

func limits(ctx context.Context, tx pgx.Tx, owner string, now int64, submit bool) error {
	var count int
	if !submit {
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM ops.works WHERE owner=$1`, owner).Scan(&count); err != nil {
			return err
		}
		if count >= 50 {
			return ErrLimit
		}
		return nil
	}
	var daily int
	err := tx.QueryRow(ctx, `SELECT count(*),
        (SELECT count(*) FROM ops.audit WHERE "actorId"=$1 AND action='提交审核' AND time>$2)
        FROM ops.works WHERE owner=$1 AND status='pending'`, owner, now-86400000).Scan(&count, &daily)
	if err != nil {
		return err
	}
	if count >= 6 || daily >= 18 {
		return ErrLimit
	}
	return nil
}

func allowed(ctx context.Context, tx pgx.Tx, owner, id string, w *Work, expected int64) error {
	var ok bool
	err := tx.QueryRow(ctx, `SELECT NOT require_verified OR EXISTS(
        SELECT FROM ops.emails WHERE owner=$1 AND verified>0) FROM ops.studio_submission_policy`, owner).Scan(&ok)
	if err != nil {
		return err
	}
	if !ok {
		return ErrForbidden
	}
	if w.Origin != "remix" {
		return nil
	}
	parent := strings.TrimPrefix(w.Source, parentPrefix)
	if parent == id || expected < 1 || expected > maxSafe {
		return ErrConflict
	}
	var author, license string
	err = tx.QueryRow(ctx, `SELECT credit,license FROM ops.studio_origins WHERE id=$1 AND published=$2`, parent, expected).Scan(&author, &license)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if author != w.Author || license != w.License || !openLicense(license) {
		return ErrInvalid
	}
	w.OriginalLicense, w.OriginalEdition = license, expected
	return nil
}

func remember(ctx context.Context, tx pgx.Tx, d Draft, next string) error {
	if d.Code == "" || d.Code == next {
		return nil
	}
	if err := one(ctx, tx, `INSERT INTO ops.studio_history (id,version,updated,format,code)
        VALUES ($1,$2,$3,$4,$5)`, d.ID, d.Version, d.Updated, d.Work.Format, d.Code); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM ops.studio_history WHERE id=$1 AND version IN
        (SELECT version FROM ops.studio_history WHERE id=$1 ORDER BY version DESC OFFSET 10)`, d.ID)
	return err
}

func persist(ctx context.Context, tx pgx.Tx, a identity, d Draft, w Work, code string, submit bool, now int64) (Result, error) {
	summary, err := json.Marshal(w)
	if err != nil {
		return Result{}, ErrInvalid
	}
	r := Result{ID: d.ID, Status: "draft", Version: d.Version + 1, Updated: now}
	if d.ID == "" {
		r.ID = "sw-" + identifier()
		err = one(ctx, tx, `INSERT INTO ops.works (id,owner,creator,status,version,updated,reason,summary,code)
            VALUES ($1,$2,coalesce((SELECT handle FROM ops.profiles WHERE owner=$2),
              (SELECT creator FROM ops.works WHERE owner=$2 ORDER BY updated,id LIMIT 1),$3),
              $4,$5,$6,$7,$8,$9)`, r.ID, a.id, identifier(), r.Status, r.Version, now, "", string(summary), code)
	} else {
		if submit {
			r.Status, d.Reason = "pending", ""
		}
		err = one(ctx, tx, `UPDATE ops.works SET status=$1,version=version+1,updated=$2,reason=$3,summary=$4,code=$5
            WHERE id=$6 AND owner=$7 AND version=$8 AND status<>'pending'`,
			r.Status, now, d.Reason, string(summary), code, d.ID, a.id, d.Version)
	}
	return r, err
}

func withdraw(ctx context.Context, tx pgx.Tx, a identity, d Draft, now int64) (Result, error) {
	err := one(ctx, tx, `UPDATE ops.works SET status='draft',version=version+1,updated=$1
        WHERE id=$2 AND owner=$3 AND version=$4 AND status='pending'`, now, d.ID, a.id, d.Version)
	if err != nil {
		return Result{}, err
	}
	return Result{d.ID, "draft", d.Version + 1, now}, audit(ctx, tx, a, "撤回审核", d.Work.Title, d.ID, now)
}

func audit(ctx context.Context, tx pgx.Tx, a identity, action, title, note string, now int64) error {
	return one(ctx, tx, `INSERT INTO ops.audit ("actorId",actor,action,target,detail,time)
        VALUES ($1,$2,$3,$4,$5,$6)`, a.id, a.name, action, title, note, now)
}

func one(ctx context.Context, tx pgx.Tx, sql string, args ...any) error {
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}
