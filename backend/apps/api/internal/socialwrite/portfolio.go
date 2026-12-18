package socialwrite

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"
)

type work map[string]any

type edition struct {
	Owner, ID, Creator string
	Published          int64
	Summary            work
	Picture, Certified bool
	Likes, Comments    int
}

// Keep the response independent of any extra keys, including private fields
// from a malformed imported summary. Code, draft metadata and cover bytes
// are never granted to the candidate.
func (e edition) project() work {
	item := work{"id": e.ID, "creator": e.Creator, "published": e.Published, "picture": e.Picture,
		"hidden": false, "likes": e.Likes, "comments": e.Comments}
	if e.Certified {
		item["certified"] = true
	}
	for _, k := range []string{"kind", "origin", "title", "description", "credit", "author", "category", "tags",
		"source", "changes", "format", "license", "ai", "price", "originalLicense", "originalEdition"} {
		if v, ok := e.Summary[k]; ok {
			item[k] = v
		}
	}
	return item
}

const editions = `SELECT e.owner,e.id,e.creator,e.published,e.summary,e.picture,e.certified,e.likes,e.comments
	FROM ops.social_editions e `

func published(ctx context.Context, tx pgx.Tx, query, owner string) ([]edition, error) {
	rows, err := tx.Query(ctx, editions+query, owner)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[edition])
}

type album struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Blurb      string   `json:"blurb"`
	Items      []string `json:"items"`
	Updated    int64    `json:"updated"`
	Visibility string   `json:"visibility"`
}

type portfolio struct {
	works, remixes, derived []work
	albums                  []album
	ids                     map[string]bool
}

func (p portfolio) filter(ids []string) []string {
	result := []string{}
	for _, id := range ids {
		if p.ids[id] {
			result = append(result, id)
		}
	}
	return result
}

func portfolioFor(ctx context.Context, tx pgx.Tx, owner string, public bool) (portfolio, error) {
	p := portfolio{[]work{}, []work{}, []work{}, []album{}, make(map[string]bool)}
	items, err := published(ctx, tx, `WHERE e.owner=$1 OR (e.summary->>'origin'='remix'
		AND e.summary->>'source' IN (SELECT '/community?item='||id FROM ops.social_editions WHERE owner=$1))
		ORDER BY e.published DESC,e.id`, owner)
	if err != nil {
		return p, err
	}
	for _, item := range items {
		if item.Owner == owner {
			p.ids[item.ID] = true
			p.works = append(p.works, item.project())
		}
	}
	const prefix = "/community?item="
	for _, item := range items {
		source, _ := item.Summary["source"].(string)
		if item.Summary["origin"] != "remix" || !strings.HasPrefix(source, prefix) {
			continue
		}
		if item.Owner == owner {
			p.remixes = append(p.remixes, item.project())
		}
		if p.ids[strings.TrimPrefix(source, prefix)] {
			p.derived = append(p.derived, item.project())
		}
	}
	rows, err := tx.Query(ctx, `SELECT id,title,blurb,items,updated,visibility
		FROM ops.social_albums WHERE owner=$1 ORDER BY updated DESC,id`, owner)
	if err != nil {
		return p, err
	}
	albums, err := pgx.CollectRows(rows, pgx.RowToStructByPos[album])
	if err != nil {
		return p, err
	}
	for _, a := range albums {
		a.Items = p.filter(a.Items)
		if !public || a.Visibility == "public" && len(a.Items) > 0 {
			p.albums = append(p.albums, a)
		}
	}
	return p, nil
}

func feed(ctx context.Context, tx pgx.Tx, actor string) ([]work, error) {
	entries, err := published(ctx, tx, `JOIN ops.follows f ON f.target=e.owner
		JOIN ops.social_people p ON p.owner=f.target
		WHERE f.follower=$1 AND p.visibility='public' ORDER BY e.published DESC,e.id LIMIT 24`, actor)
	if err != nil {
		return nil, err
	}
	items := make([]work, 0, len(entries))
	for _, e := range entries {
		items = append(items, e.project())
	}
	return items, nil
}

func followList(ctx context.Context, tx pgx.Tx, actor string) ([]map[string]any, error) {
	rows, err := tx.Query(ctx, people+`WHERE owner IN (SELECT target FROM ops.follows
		WHERE follower=$1 ORDER BY since DESC,target LIMIT 500) AND visibility='public'
		ORDER BY (SELECT since FROM ops.follows WHERE follower=$1 AND target=owner) DESC,owner`, actor)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		p, err := scanPerson(rows)
		if err != nil {
			return nil, err
		}
		if p.visible("") {
			items = append(items, p.summary())
		}
	}
	return items, rows.Err()
}
