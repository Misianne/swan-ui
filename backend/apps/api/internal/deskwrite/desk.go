package deskwrite

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Folder struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Items []string `json:"items"`
}

// Desk excludes preferences, unpublished work, credentials and account IDs.
type Desk struct {
	Saved    []string         `json:"saved"`
	Recent   []string         `json:"recent"`
	SavedAt  map[string]int64 `json:"savedAt"`
	RecentAt map[string]int64 `json:"recentAt"`
	Folders  []Folder         `json:"folders"`
	Paused   bool             `json:"paused"`
}

type Edit struct {
	Action, ID string
	Paused     bool
}

func readDesk(ctx context.Context, tx pgx.Tx, id string, lock bool) (Desk, error) {
	query := `SELECT coalesce(state->'saved','[]'),coalesce(state->'recent','[]'),
        coalesce(state->'_desk','{}') FROM main.accounts
        WHERE id=$1 AND json_typeof(state)='object'`
	if lock {
		query += " FOR UPDATE"
	}
	var saved, recent []string
	var meta []byte
	err := tx.QueryRow(ctx, query, id).Scan(&saved, &recent, &meta)
	if errors.Is(err, pgx.ErrNoRows) {
		return Desk{}, ErrUnauthenticated
	}
	if err != nil {
		return Desk{}, err
	}
	d := Desk{SavedAt: map[string]int64{}, RecentAt: map[string]int64{}, Folders: []Folder{}}
	if len(meta) == 0 || string(meta) == "null" || json.Unmarshal(meta, &d) != nil ||
		saved == nil || recent == nil || d.SavedAt == nil || d.RecentAt == nil || d.Folders == nil {
		return Desk{}, ErrUnavailable
	}
	d.Saved, d.Recent = saved, recent
	return d, nil
}

func ReadDesk(ctx context.Context, db *pgxpool.Pool, s Session) (Desk, error) {
	return private(ctx, db, s, false, func(tx pgx.Tx, a actor) (Desk, error) {
		return readDesk(ctx, tx, a.id, false)
	})
}

func remove(list []string, id string) []string {
	return slices.DeleteFunc(list, func(value string) bool { return value == id })
}

// The visible predicate comes from the trusted catalog, never from request
// fields. Removal still works when the resource has since disappeared.
func (d *Desk) apply(e Edit, visible func(string) bool, ms int64) (bool, error) {
	if e.Action == "clear" || e.Action == "pause" {
		if e.ID != "" {
			return false, ErrInvalid
		}
	} else if e.ID == "" || !utf8.ValidString(e.ID) || strings.ContainsRune(e.ID, 0) || utf8.RuneCountInString(e.ID) > 150 {
		return false, ErrInvalid
	}
	if (e.Action == "save" || e.Action == "visit") && (visible == nil || !visible(e.ID)) {
		return false, ErrNotFound
	}
	switch e.Action {
	case "save":
		if slices.Contains(d.Saved, e.ID) {
			return false, nil
		}
		d.Saved = append([]string{e.ID}, d.Saved...)
		d.SavedAt[e.ID] = ms
	case "unsave":
		if !slices.Contains(d.Saved, e.ID) {
			return false, nil
		}
		d.Saved = remove(d.Saved, e.ID)
		delete(d.SavedAt, e.ID)
		for i := range d.Folders {
			d.Folders[i].Items = remove(d.Folders[i].Items, e.ID)
		}
	case "visit":
		if d.Paused {
			return false, nil
		}
		d.Recent = append([]string{e.ID}, remove(d.Recent, e.ID)...)
		if len(d.Recent) > 50 {
			for _, id := range d.Recent[50:] {
				delete(d.RecentAt, id)
			}
			d.Recent = d.Recent[:50]
		}
		d.RecentAt[e.ID] = ms
	case "forget":
		if !slices.Contains(d.Recent, e.ID) {
			return false, nil
		}
		d.Recent = remove(d.Recent, e.ID)
		delete(d.RecentAt, e.ID)
	case "clear":
		if len(d.Recent) == 0 && len(d.RecentAt) == 0 {
			return false, nil
		}
		d.Recent = []string{}
		d.RecentAt = map[string]int64{}
	case "pause":
		if d.Paused == e.Paused {
			return false, nil
		}
		d.Paused = e.Paused
	default:
		return false, ErrInvalid
	}
	return true, nil
}

func EditDesk(ctx context.Context, db *pgxpool.Pool, s Session, e Edit, visible func(string) bool) (Desk, error) {
	return private(ctx, db, s, true, func(tx pgx.Tx, a actor) (Desk, error) {
		d, err := readDesk(ctx, tx, a.id, true)
		if err != nil {
			return Desk{}, err
		}
		var ms int64
		if err = tx.QueryRow(ctx, `SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint`).Scan(&ms); err != nil {
			return Desk{}, err
		}
		changed, err := d.apply(e, visible, ms)
		if err != nil || !changed {
			return d, err
		}
		// Merge only owned keys into 001's JSON. Folder order never changes
		// in these operations. Preserve any additional per-folder metadata.
		tag, err := tx.Exec(ctx, `WITH patch AS (SELECT $2::jsonb AS j)
            UPDATE main.accounts a SET state=(a.state::jsonb || jsonb_build_object(
              'saved', j->'saved', 'recent', j->'recent',
              '_desk', coalesce(a.state::jsonb->'_desk','{}') || (j-'saved'-'recent') ||
                jsonb_build_object('folders',coalesce((
                  SELECT jsonb_agg(f || jsonb_build_object('items',j->'folders'->(n::int-1)->'items') ORDER BY n)
                  FROM jsonb_array_elements(a.state::jsonb->'_desk'->'folders') WITH ORDINALITY AS old(f,n)
                ),'[]'))
            ))::json FROM patch WHERE a.id=$1`, a.id, d)
		if err != nil {
			return Desk{}, err
		}
		if tag.RowsAffected() != 1 {
			return Desk{}, ErrConflict
		}
		return d, nil
	})
}
