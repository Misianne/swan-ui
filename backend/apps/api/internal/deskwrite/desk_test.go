package deskwrite

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestDeskActions(t *testing.T) {
	d := Desk{
		Saved: []string{"legacy", "gone"}, Recent: []string{"gone"},
		SavedAt: map[string]int64{"gone": 1}, RecentAt: map[string]int64{"gone": 2},
		Folders: []Folder{{Items: []string{"legacy", "gone"}}, {Items: []string{"gone"}}},
	}
	visible := func(id string) bool { return id != "gone" }
	apply := func(e Edit, ms int64, change bool) {
		t.Helper()
		changed, err := d.apply(e, visible, ms)
		if changed != change || err != nil {
			t.Fatal("unexpected desk transition")
		}
	}
	apply(Edit{Action: "save", ID: "legacy"}, 5, false)
	apply(Edit{Action: "save", ID: "new"}, 10, true)
	apply(Edit{Action: "save", ID: "new"}, 11, false)
	apply(Edit{Action: "unsave", ID: "gone"}, 12, true)
	apply(Edit{Action: "unsave", ID: "gone"}, 13, false)
	if !slices.Equal(d.Saved, []string{"new", "legacy"}) || len(d.SavedAt) != 1 || d.SavedAt["new"] != 10 ||
		!slices.Equal(d.Folders[0].Items, []string{"legacy"}) || len(d.Folders[1].Items) != 0 || len(d.Recent) != 1 {
		t.Fatal("duplicate save, legacy timestamp, folder or history drift")
	}
	apply(Edit{Action: "forget", ID: "gone"}, 14, true)
	apply(Edit{Action: "forget", ID: "gone"}, 15, false)
	for i := 0; i < 51; i++ {
		apply(Edit{Action: "visit", ID: strconv.Itoa(i)}, int64(20+i), true)
	}
	apply(Edit{Action: "visit", ID: "1"}, 75, true)
	apply(Edit{Action: "pause", Paused: true}, 76, true)
	apply(Edit{Action: "visit", ID: "other"}, 77, false)
	if len(d.Recent) != 50 || len(d.RecentAt) != 50 || d.Recent[0] != "1" || d.Recent[1] != "50" || d.RecentAt["1"] != 75 || d.RecentAt["0"] != 0 {
		t.Fatal("visit ordering, pause or eviction drift")
	}
	apply(Edit{Action: "clear"}, 78, true)
	apply(Edit{Action: "clear"}, 79, false)
	if !d.Paused || d.Recent == nil || len(d.Recent) != 0 || len(d.RecentAt) != 0 || len(d.Saved) != 2 {
		t.Fatal("clear drift")
	}
	for _, e := range []Edit{{Action: "save", ID: "gone"}, {Action: "visit", ID: "gone"}, {Action: "bookmark", ID: "new"},
		{Action: "forget", ID: strings.Repeat("x", 151)}, {Action: "pause", ID: "x"}, {Action: "unsave", ID: "\x00"}} {
		if changed, err := d.apply(e, visible, 90); changed || err == nil {
			t.Fatal("invalid action accepted")
		}
	}
}

func TestBoardRevisionAndRotation(t *testing.T) {
	b := Board{Visibility: "private", Revision: 1}
	for _, e := range []BoardEdit{
		{Action: "share"}, {Action: "save", Revision: 2, Title: "stale"},
		{Action: "save", Revision: 1, Title: strings.Repeat("题", 49)},
		{Action: "share", Revision: 1, Title: "extra"}, {Action: "delete", Revision: 1},
	} {
		if e.prepare(&b) == nil {
			t.Fatal("invalid board request accepted")
		}
	}
	share := BoardEdit{Revision: 1, Action: "share"}
	if share.prepare(&b) != nil || !tokenPattern.MatchString(strings.TrimPrefix(b.SharePath, sharePrefix)) {
		t.Fatal("share failed")
	}
	first := b.SharePath
	if share.prepare(&b) != nil || b.SharePath != first {
		t.Fatal("live link rotated")
	}
	if (BoardEdit{Revision: 1, Action: "unshare"}).prepare(&b) != nil || b.SharePath != "" || b.Visibility != "private" {
		t.Fatal("revoke failed")
	}
	if share.prepare(&b) != nil || b.SharePath == first {
		t.Fatal("revoked link reused")
	}
	raw, err := json.Marshal(b.Shared)
	if err != nil || string(raw) != `{"title":"","description":"","theme":"","updated":0}` {
		t.Fatal("unexpected public fields")
	}
}

func TestFailureBoundaries(t *testing.T) {
	for _, code := range []string{"40001", "40P01"} {
		if !retryable(fmt.Errorf("wrapped: %w", &pgconn.PgError{Code: code})) {
			t.Fatal("aborted transaction not recognized")
		}
	}
	for _, err := range []error{ErrConflict, io.EOF, errors.New("40001"), &pgconn.PgError{Code: "23505"}, &pgconn.PgError{Code: "08007"}} {
		if retryable(err) {
			t.Fatal("unsafe retry")
		}
	}
	ctx := t.Context()
	if _, err := ReadDesk(ctx, nil, Session{}); err != ErrUnauthenticated {
		t.Fatal("bad digest")
	}
	if _, err := ReadDesk(ctx, nil, Session{Digest: strings.Repeat("a", 64)}); err != ErrInvalid {
		t.Fatal("missing account guard")
	}
	if _, err := ReadBoard(ctx, nil, Session{Digest: strings.Repeat("a", 64), Expected: "demo"}, ""); err != ErrUnavailable {
		t.Fatal("nil pool")
	}
	if _, err := ReadShared(ctx, nil, strings.Repeat("A", 48)); err != ErrNotFound {
		t.Fatal("bad share token")
	}
}

func TestFixtureEnvelope(t *testing.T) {
	role := func(key string) login {
		return login{"desk_" + strings.Repeat(key, 24), strings.Repeat(key, 64)}
	}
	owner := func(key string) member {
		return member{role(key), strings.Repeat(key, 8) + "-0000-4000-8000-000000000000", strings.Repeat(key, 64), strings.Repeat(key, 20)}
	}
	f := fixture{owner("a"), owner("b"), role("c"), "refresh", ""}
	raw, err := json.Marshal(f)
	if err != nil {
		t.Fatal("fixture encoding")
	}
	valid := string(raw)
	if decoded, ok := readFixture(strings.NewReader(valid)); !ok || decoded != f {
		t.Fatal("fixture rejected")
	}
	for _, bad := range []string{
		valid + "{}", strings.Repeat(" ", 1537),
		strings.Replace(valid, `"Scenario"`, `"Scenario":"share","Scenario"`, 1),
		strings.Replace(valid, `"A":`, `"Host":"outside","A":`, 1),
		strings.Replace(valid, "refresh", "unknown", 1),
		strings.Replace(valid, f.A.ID, f.B.ID, 1),
		strings.Replace(valid, f.Guest.User, "admin", 1),
	} {
		if _, ok := readFixture(strings.NewReader(bad)); ok {
			t.Fatal("invalid fixture accepted")
		}
	}
}
