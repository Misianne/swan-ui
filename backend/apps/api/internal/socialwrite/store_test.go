package socialwrite

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

func pointer[T any](x T) *T { return &x }

func sample() person {
	return person{Owner: "author", Handle: "aaaaaaaaaaaaaaaaaaaa", Nickname: "Name", Theme: "iris", Updated: 10,
		Avatar: true, Growth: growth{Layout: "gallery", Visibility: "public", Pinned: []string{"public"}}}
}

func TestVisibilityAndProjection(t *testing.T) {
	p := sample()
	text, target := notice(p)
	if text != "Name 关注了你。" || target != "/community?author="+p.Handle || !p.visible("") {
		t.Fatal("public sender")
	}
	if !reflect.DeepEqual(p.summary(), map[string]any{"handle": p.Handle, "nickname": "Name", "bio": "", "url": "", "theme": "iris",
		"avatar": "/api/avatar/" + p.Handle + "?v=10", "certified": false}) {
		t.Fatal("extra or missing public field")
	}
	p.Growth.Visibility = "hidden"
	if p.visible("") || p.visible("other") || !p.visible(p.Owner) {
		t.Fatal("private page")
	}
	for _, sender := range []person{p, {}, {Owner: "fan", Handle: "bad", Nickname: "Private", Growth: growth{Visibility: "public"}}} {
		text, target = notice(sender)
		if text != "一位读者关注了你。" || target != "#network" {
			t.Fatal("private sender disclosed")
		}
	}
	p.Growth.Visibility = "unknown"
	if p.visible(p.Owner) {
		t.Fatal("invalid visibility")
	}
	w := edition{ID: "approved", Summary: work{"title": "work", "owner": "private", "code": "private", "id": "private", "avatar": "private"}}
	b, err := json.Marshal(w.project())
	if err != nil || strings.Contains(string(b), "private") {
		t.Fatal("unknown summary key exposed")
	}
}

func TestProfileFields(t *testing.T) {
	p := sample()
	content := portfolio{ids: map[string]bool{"public": true}}
	next, denied := (ProfilePatch{
		Nickname: pointer("\ufeff  名称 "), Skills: pointer([]string{" UI ", "ui", "中文"}),
		Links:  pointer([]Link{{" Link ", "HTTPS://EXAMPLE.TEST:443"}}),
		Pinned: pointer([]string{"public", "public"}),
	}).merge(p, content)
	if denied.Status != 0 || next.Nickname != "名称" || next.Theme != p.Theme || next.Growth.Visibility != "public" ||
		!reflect.DeepEqual(next.Growth.Pinned, []string{"public"}) || !reflect.DeepEqual(next.Growth.Skills, []string{"UI", "中文"}) ||
		!reflect.DeepEqual(next.Growth.Links, []Link{{"Link", "https://example.test/"}}) {
		t.Fatal("profile defaults or normalization")
	}
	for i, patch := range []ProfilePatch{
		{ID: pointer("other")}, {Owner: pointer("other")}, {Handle: pointer("other")},
		{Nickname: pointer(" ")}, {Nickname: pointer("two\nlines")}, {Nickname: pointer(strings.Repeat("🕊", 17))},
		{Bio: pointer("\x00")}, {Theme: pointer("unknown")}, {Visibility: pointer("private")}, {Layout: pointer("unknown")},
		{Skills: pointer(make([]string, 9))}, {Pinned: pointer([]string{"draft"})}, {Pinned: pointer(make([]string, 4))},
		{URL: pointer("https://localhost")}, {URL: pointer("https://x.local")}, {URL: pointer("https://example.test:44")},
		{URL: pointer("http://example.test")}, {Links: pointer([]Link{{"A", "https://example.test"}, {"B", "https://example.test/"}})},
	} {
		status := 400
		if i < 3 {
			status = 403
		}
		if _, out := patch.merge(p, content); out.Status != status {
			t.Errorf("invalid patch %d", i)
		}
	}
	if _, pass := text(strings.Repeat("🕊", 16), 32, true); !pass {
		t.Fatal("UTF-16 boundary")
	}
}

func TestOwnerBinding(t *testing.T) {
	for _, action := range []string{"profile", "follow", "inbox", "network", "read", "delete", "readAll"} {
		r := Request{Action: action, Expected: "fan"}
		if r.authorize("").Status != 401 || r.authorize("fan").Status != 0 {
			t.Fatal(action)
		}
		if r.write() && r.authorize("author").Status != 409 {
			t.Fatal("account switch")
		}
	}
	if (Request{Action: "creator"}).authorize("").Status != 0 {
		t.Fatal("anonymous creator")
	}
	if validID(nil) || validID(pointer(int64(maxSafeInteger+1))) || validID(pointer(int64(-maxSafeInteger-1))) ||
		!validID(pointer(int64(maxSafeInteger))) || !validID(pointer(int64(0))) {
		t.Fatal("message ID")
	}
}

// A simulated driver verifies that an inbox response assembled before
// revocation or a failed commit is never handed to the caller.
type simulated struct {
	pgx.Tx
	calls, commits, rollbacks int
	revoke, failCommit        bool
}

type fakeRow func(...any) error

func (r fakeRow) Scan(v ...any) error { return r(v...) }
func (s *simulated) BeginTx(_ context.Context, o pgx.TxOptions) (pgx.Tx, error) {
	if o.IsoLevel != pgx.ReadCommitted {
		return nil, errors.New("stale snapshot")
	}
	return s, nil
}
func (s *simulated) QueryRow(_ context.Context, sql string, _ ...any) pgx.Row {
	return fakeRow(func(v ...any) error {
		switch {
		case strings.Contains(sql, "ops.settings"):
			*v[0].(*int64) = 1
		case strings.Contains(sql, "main.sessions"):
			s.calls++
			if s.calls == 2 && s.revoke {
				return pgx.ErrNoRows
			}
			*v[0].(*string) = "fan"
		case strings.Contains(sql, "ops.inbox"):
			*v[0].(*int) = 0
		default:
			return errors.New("unknown statement")
		}
		return nil
	})
}

type empty struct{ pgx.Rows }

func (empty) Close()                                                         {}
func (empty) Next() bool                                                     { return false }
func (empty) Err() error                                                     { return nil }
func (s *simulated) Query(context.Context, string, ...any) (pgx.Rows, error) { return empty{}, nil }
func (s *simulated) Commit(context.Context) error {
	s.commits++
	if s.failCommit {
		return errors.New("private driver diagnostics")
	}
	return nil
}
func (s *simulated) Rollback(context.Context) error { s.rollbacks++; return nil }

func TestDiscardUncommittedResults(t *testing.T) {
	for _, tc := range []struct {
		revoke, fail    bool
		status, commits int
	}{{false, false, 200, 1}, {true, false, 401, 0}, {false, true, 503, 1}} {
		db := &simulated{revoke: tc.revoke, failCommit: tc.fail}
		cookie := rand.Text()
		out := apply(t.Context(), db, Request{Action: "inbox", Token: cookie})
		if out.Status != tc.status || db.commits != tc.commits || db.rollbacks != 1 || db.calls != 2 {
			t.Fatal("incorrect transaction boundary")
		}
		raw, err := json.Marshal(out.Body)
		if err != nil || strings.Contains(string(raw), "private") || strings.Contains(string(raw), "items") != (out.Status == 200) {
			t.Fatal("uncommitted data returned")
		}
	}
}
