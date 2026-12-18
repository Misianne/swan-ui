package deskwrite

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	boardPattern = regexp.MustCompile(`^[a-f0-9]{20}$`)
	tokenPattern = regexp.MustCompile(`^[a-f0-9]{48}$`)
	itemPattern  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$`)
)

// Shared is an allowlist. Private IDs, resource notes and the bearer token
// have no place in the guest response.
type Shared struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Theme       string `json:"theme"`
	Updated     int64  `json:"updated"`
}

type Board struct {
	Shared
	ID         string `json:"id"`
	Cover      string `json:"coverRef"`
	Visibility string `json:"visibility"`
	Revision   int64  `json:"revision"`
	SharePath  string `json:"sharePath"`
}

type BoardEdit struct {
	ID, Action, Title string
	Cover             *string
	Revision          int64
}

const sharePrefix = "/dashboard?board="
const boardFields = `id,title,description,theme,updated,cover_ref,visibility,revision,coalesce(share_token,'')`

func scanBoard(row pgx.Row, missing error) (Board, error) {
	var b Board
	var token string
	err := row.Scan(&b.ID, &b.Title, &b.Description, &b.Theme, &b.Updated, &b.Cover, &b.Visibility, &b.Revision, &token)
	if errors.Is(err, pgx.ErrNoRows) {
		return Board{}, missing
	}
	if err != nil {
		return Board{}, err
	}
	if b.Visibility == "public" && tokenPattern.MatchString(token) {
		b.SharePath = sharePrefix + token
	}
	return b, nil
}

func owned(ctx context.Context, tx pgx.Tx, a actor, id string) (Board, error) {
	if !boardPattern.MatchString(id) {
		return Board{}, ErrInvalid
	}
	return scanBoard(tx.QueryRow(ctx, `SELECT `+boardFields+` FROM ops.project_boards WHERE id=$1 AND owner=$2`, id, a.id), ErrNotFound)
}

func ReadBoard(ctx context.Context, db *pgxpool.Pool, s Session, id string) (Board, error) {
	return private(ctx, db, s, false, func(tx pgx.Tx, a actor) (Board, error) {
		return owned(ctx, tx, a, id)
	})
}

func (e BoardEdit) prepare(b *Board) error {
	if e.Revision < 1 || e.Revision >= 1<<53-1 {
		return ErrInvalid
	}
	if e.Revision != b.Revision {
		return ErrConflict
	}
	if e.Action != "save" && (e.Title != "" || e.Cover != nil) {
		return ErrInvalid
	}
	switch e.Action {
	case "save":
		title := strings.TrimSpace(e.Title)
		if title == "" || !utf8.ValidString(title) || utf8.RuneCountInString(title) > 48 || strings.IndexFunc(title, unicode.IsControl) >= 0 {
			return ErrInvalid
		}
		b.Title = title
		if e.Cover != nil {
			if *e.Cover != "" && !itemPattern.MatchString(*e.Cover) {
				return ErrInvalid
			}
			b.Cover = *e.Cover
		}
	case "share":
		if b.SharePath == "" {
			var bytes [24]byte
			rand.Read(bytes[:])
			b.SharePath = sharePrefix + hex.EncodeToString(bytes[:])
		}
		b.Visibility = "public"
	case "unshare":
		b.Visibility, b.SharePath = "private", ""
	default:
		return ErrInvalid
	}
	return nil
}

func EditBoard(ctx context.Context, db *pgxpool.Pool, s Session, e BoardEdit) (Board, error) {
	return private(ctx, db, s, true, func(tx pgx.Tx, a actor) (Board, error) {
		b, err := owned(ctx, tx, a, e.ID)
		if err != nil {
			return Board{}, err
		}
		if err = e.prepare(&b); err != nil {
			return Board{}, err
		}
		// A damaged reference must never prevent revoking a live link.
		if e.Action != "unshare" {
			var valid bool
			err = tx.QueryRow(ctx, `SELECT
                ($2::text='' OR EXISTS (SELECT FROM ops.project_board_items WHERE board=$1 AND item=$2))
                AND NOT EXISTS (SELECT FROM ops.project_board_items i WHERE i.board=$1 AND i.section_id<>''
                    AND NOT EXISTS (SELECT FROM ops.project_board_sections s
                        WHERE s.board=i.board AND s.id=i.section_id))`, b.ID, b.Cover).Scan(&valid)
			if err != nil {
				return Board{}, err
			}
			if !valid {
				return Board{}, ErrInvalid
			}
		}
		token := strings.TrimPrefix(b.SharePath, sharePrefix)
		b, err = scanBoard(tx.QueryRow(ctx, `UPDATE ops.project_boards
            SET title=$3,cover_ref=$4,visibility=$5,share_token=nullif($6,''),
                revision=revision+1,updated=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
            WHERE id=$1 AND owner=$2 AND revision=$7 RETURNING `+boardFields,
			b.ID, a.id, b.Title, b.Cover, b.Visibility, token, e.Revision), ErrConflict)
		if err != nil {
			return Board{}, err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO ops.audit("actorId",actor,action,target,detail,time)
            VALUES ($1,$2,$3,$4,'',$5)`, a.id, a.name, "board."+e.Action, b.ID, b.Updated)
		if err != nil {
			return Board{}, err
		}
		if tag.RowsAffected() != 1 {
			return Board{}, ErrUnavailable
		}
		return b, nil
	})
}

// ReadShared uses the distinct, read-only guest pool. Its RLS policy also
// checks the transaction-local token. A pooled connection cannot retain it.
func ReadShared(ctx context.Context, guest *pgxpool.Pool, token string) (Shared, error) {
	if !tokenPattern.MatchString(token) {
		return Shared{}, ErrNotFound
	}
	return transaction(ctx, guest, false, func(tx pgx.Tx) (Shared, error) {
		if _, err := tx.Exec(ctx, `SELECT set_config('swan.desk_token',$1,true)`, token); err != nil {
			return Shared{}, err
		}
		var out Shared
		err := tx.QueryRow(ctx, `SELECT b.title,b.description,b.theme,b.updated FROM ops.project_boards b
            JOIN main.accounts a ON a.id=b.owner LEFT JOIN ops.people p ON p.id=a.id
            WHERE b.visibility='public' AND b.share_token=$1 AND coalesce(p.disabled,0)=0`, token).
			Scan(&out.Title, &out.Description, &out.Theme, &out.Updated)
		if errors.Is(err, pgx.ErrNoRows) {
			return Shared{}, ErrNotFound
		}
		return out, err
	})
}
