package deskwrite

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type login struct{ User, Secret string }
type member struct {
	login
	ID, Digest, Board string
}
type fixture struct {
	A, B            member
	Guest           login
	Scenario, Token string
}

func readFixture(in io.Reader) (fixture, bool) {
	var f fixture
	raw, err := io.ReadAll(io.LimitReader(in, 1537))
	if err != nil || len(raw) > 1536 || json.Unmarshal(raw, &f) != nil {
		return f, false
	}
	canonical, err := json.Marshal(f)
	if err != nil || !bytes.Equal(raw, canonical) || f.A.ID == f.B.ID || f.A.Board == f.B.Board ||
		f.A.Digest == f.B.Digest || f.Token != "" && !tokenPattern.MatchString(f.Token) {
		return f, false
	}
	user := regexp.MustCompile(`^desk_[a-f0-9]{24}$`)
	id := regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
	for _, l := range []login{f.A.login, f.B.login, f.Guest} {
		if !user.MatchString(l.User) || !digestPattern.MatchString(l.Secret) {
			return f, false
		}
	}
	for _, m := range []member{f.A, f.B} {
		if !id.MatchString(m.ID) || !digestPattern.MatchString(m.Digest) || !boardPattern.MatchString(m.Board) {
			return f, false
		}
	}
	switch f.Scenario {
	case "denied", "desk", "refresh", "peer", "clear", "badReference", "rollback", "race", "share", "interrupted", "unshare", "inactive", "expired":
		return f, true
	}
	return f, false
}

func openTrial(t *testing.T, ctx context.Context, l login, guest bool) *pgxpool.Pool {
	t.Helper()
	cfg, err := pgxpool.ParseConfig("postgres://127.0.0.1:4556/postgres?sslmode=disable&sslrootcert=&sslcert=&sslkey=&passfile=" + url.QueryEscape(os.DevNull))
	if err != nil {
		t.Fatal("invalid connection settings")
	}
	cfg.MaxConns = 2
	cfg.ConnConfig.Password, cfg.ConnConfig.User = l.Secret, l.User
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "8000", "lock_timeout": "6000"}
	cfg.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		var ok bool
		err := conn.QueryRow(ctx, `SELECT current_user::text=$1 AND session_user=current_user
            AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
            AND rolcanlogin AND rolconnlimit=2
            AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
            AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
            AND NOT has_database_privilege(current_database(),'CREATE,TEMP')
            AND NOT has_schema_privilege('public','CREATE')
            AND to_regclass('public.import_batch') IS NOT NULL
            AND row_security_active('main.accounts') AND row_security_active('ops.people')
            AND row_security_active('ops.project_boards') AND row_security_active('main.sessions')
            AND row_security_active('ops.project_board_items') AND row_security_active('ops.project_board_sections')
            AND row_security_active('ops.audit')
            AND NOT has_column_privilege('main.accounts','password_hash','SELECT,UPDATE')
            AND NOT has_column_privilege('main.accounts','login','SELECT,UPDATE')
            AND NOT has_any_column_privilege('main.sessions','INSERT,UPDATE')
            AND NOT has_any_column_privilege('ops.audit','SELECT')
            AND NOT has_column_privilege('ops.project_boards','owner','UPDATE')
            AND NOT has_table_privilege('ops.project_boards','DELETE')
            AND NOT has_any_column_privilege('ops.works','SELECT')
            AND has_column_privilege('main.accounts','state','UPDATE')<>$2
            AND has_column_privilege('ops.project_boards','share_token','UPDATE')<>$2
            AND has_column_privilege('main.sessions','digest','SELECT')<>$2
            FROM pg_roles r WHERE rolname=current_user`, l.User, guest).Scan(&ok)
		if err != nil || !ok {
			return errors.New("unsafe trial role")
		}
		return nil
	}
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("invalid trial pool")
	}
	t.Cleanup(db.Close)
	if db.Ping(ctx) != nil {
		t.Fatal("trial verification failed")
	}
	return db
}

func TestDeskHandoff(t *testing.T) {
	if os.Getenv("SWAN_DESK_EXERCISE") != "1" {
		t.Skip("requires the isolated desk launcher")
	}
	for _, pair := range os.Environ() {
		key, _, _ := strings.Cut(pair, "=")
		if strings.HasPrefix(strings.ToUpper(key), "PG") || strings.EqualFold(key, "DATABASE_URL") {
			t.Fatal("unexpected database environment")
		}
	}
	f, ok := readFixture(os.Stdin)
	if !ok {
		t.Fatal("invalid desk fixture")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 22*time.Second)
	defer cancel()
	a, b, guest := openTrial(t, ctx, f.A.login, false), openTrial(t, ctx, f.B.login, false), openTrial(t, ctx, f.Guest, true)
	sa, sb := Session{f.A.Digest, f.A.ID}, Session{f.B.Digest, f.B.ID}
	visible := func(id string) bool { return id == "new" || id == "kept" }
	desk := func(e Edit) Desk {
		t.Helper()
		d, err := EditDesk(ctx, a, sa, e, visible)
		if err != nil {
			t.Fatal("desk change failed")
		}
		return d
	}
	board := func(action string, rev int64, want error) Board {
		t.Helper()
		out, err := EditBoard(ctx, a, sa, BoardEdit{ID: f.A.Board, Action: action, Revision: rev})
		if err != want || err != nil && out != (Board{}) || err == nil && out.Revision != rev+1 {
			t.Fatal("unexpected board outcome")
		}
		return out
	}
	public := func(token string, want Shared) {
		t.Helper()
		view, err := ReadShared(ctx, guest, token)
		if view != want || want == (Shared{}) && err != ErrNotFound || want != (Shared{}) && err != nil {
			t.Fatal("unexpected guest view")
		}
		var count int
		if guest.QueryRow(ctx, `SELECT count(share_token) FROM ops.project_boards`).Scan(&count) != nil || count != 0 {
			t.Fatal("guest token retained")
		}
	}
	switch f.Scenario {
	case "denied":
		wrong := Session{sa.Digest, sb.Expected}
		if _, err := EditDesk(ctx, a, wrong, Edit{Action: "clear"}, nil); err != ErrConflict {
			t.Fatal("account guard missed")
		}
		if _, err := ReadDesk(ctx, b, sa); err != ErrUnauthenticated {
			t.Fatal("cross-session read")
		}
		if _, err := ReadBoard(ctx, b, sb, f.A.Board); err != ErrNotFound {
			t.Fatal("cross-board read")
		}
		if _, err := EditBoard(ctx, b, sb, BoardEdit{ID: f.A.Board, Action: "share", Revision: 1}); err != ErrNotFound {
			t.Fatal("cross-board write")
		}
		if _, err := EditDesk(ctx, a, sa, Edit{Action: "save", ID: "gone"}, visible); err != ErrNotFound {
			t.Fatal("unavailable save")
		}
		other := "other"
		if _, err := EditBoard(ctx, a, sa, BoardEdit{ID: f.A.Board, Action: "save", Title: "trial", Cover: &other, Revision: 1}); err != ErrInvalid {
			t.Fatal("cross-board cover")
		}
		public(strings.Repeat("a", 48), Shared{})
	case "desk":
		saved := desk(Edit{Action: "save", ID: "new"})
		if saved.SavedAt["new"] == 0 || desk(Edit{Action: "save", ID: "new"}).SavedAt["new"] != saved.SavedAt["new"] {
			t.Fatal("save replay drift")
		}
		desk(Edit{Action: "visit", ID: "new"})
		for range 2 {
			desk(Edit{Action: "unsave", ID: "gone"})
			desk(Edit{Action: "forget", ID: "gone"})
		}
	case "refresh":
		d, err := ReadDesk(ctx, a, sa)
		if err != nil || !slices.Equal(d.Saved, []string{"new", "kept"}) || !slices.Equal(d.Recent, []string{"new", "kept"}) ||
			len(d.Folders) != 1 || !slices.Equal(d.Folders[0].Items, []string{"kept"}) || len(d.SavedAt) != 1 || len(d.RecentAt) != 1 {
			t.Fatal("refresh drift")
		}
		peer, err := ReadDesk(ctx, b, sb)
		if err != nil || !slices.Equal(peer.Saved, []string{"other"}) || len(peer.Recent) != 0 || len(peer.Folders) != 0 {
			t.Fatal("other desk drift")
		}
		if _, err := EditDesk(ctx, b, Session{sb.Digest, sa.Expected}, Edit{Action: "clear"}, nil); err != ErrConflict {
			t.Fatal("stale tab accepted")
		}
	case "peer":
		d, err := EditDesk(ctx, b, sb, Edit{Action: "save", ID: "new"}, visible)
		if err != nil || !slices.Equal(d.Saved, []string{"new", "other"}) || len(d.SavedAt) != 1 {
			t.Fatal("peer save failed")
		}
	case "clear":
		desk(Edit{Action: "clear"})
		desk(Edit{Action: "pause", Paused: true})
		if d := desk(Edit{Action: "visit", ID: "new"}); !d.Paused || len(d.Recent) != 0 || len(d.RecentAt) != 0 {
			t.Fatal("paused visit")
		}
	case "badReference":
		board("share", 1, ErrInvalid)
	case "rollback":
		board("share", 1, ErrUnavailable)
	case "race":
		type result struct {
			b   Board
			err error
		}
		replies := make(chan result, 2)
		start := make(chan struct{})
		for _, title := range []string{"first", "second"} {
			go func() {
				<-start
				out, err := EditBoard(ctx, a, sa, BoardEdit{ID: f.A.Board, Action: "save", Title: title, Revision: 1})
				replies <- result{out, err}
			}()
		}
		close(start)
		winner, loser := <-replies, <-replies
		if winner.err != nil {
			winner, loser = loser, winner
		}
		now, err := ReadBoard(ctx, a, sa, f.A.Board)
		if winner.err != nil || loser.err != ErrConflict || loser.b != (Board{}) || err != nil || now != winner.b || now.Revision != 2 {
			t.Fatal("revision race failed")
		}
		board("share", 1, ErrConflict)
	case "share":
		out := board("share", 2, nil)
		token := strings.TrimPrefix(out.SharePath, sharePrefix)
		if out.Visibility != "public" || !tokenPattern.MatchString(token) {
			t.Fatal("missing share")
		}
		public(token, out.Shared)
		if _, err := ReadBoard(ctx, b, sb, f.A.Board); err != ErrNotFound {
			t.Fatal("public token bypassed ownership")
		}
	case "interrupted":
		board("unshare", 3, ErrUnauthenticated)
	case "unshare":
		current, err := ReadBoard(ctx, a, sa, f.A.Board)
		if err != nil || current.SharePath != sharePrefix+f.Token {
			t.Fatal("share refresh failed")
		}
		public(f.Token, current.Shared)
		board("unshare", 2, ErrConflict)
		revoked := board("unshare", 3, nil)
		if revoked.Visibility != "private" || revoked.SharePath != "" {
			t.Fatal("share not cleared")
		}
		public(f.Token, Shared{})
		next := board("share", 4, nil)
		fresh := strings.TrimPrefix(next.SharePath, sharePrefix)
		if fresh == f.Token {
			t.Fatal("share reused")
		}
		public(f.Token, Shared{})
		public(fresh, next.Shared)
		board("unshare", 5, nil)
		public(fresh, Shared{})
	case "inactive", "expired":
		if d, err := ReadDesk(ctx, a, sa); err != ErrUnauthenticated || d.Saved != nil {
			t.Fatal("inactive desk visible")
		}
		if _, err := EditDesk(ctx, a, sa, Edit{Action: "clear"}, nil); err != ErrUnauthenticated {
			t.Fatal("inactive desk write")
		}
		if _, err := ReadBoard(ctx, a, sa, f.A.Board); err != ErrUnauthenticated {
			t.Fatal("inactive board visible")
		}
		if f.Scenario == "inactive" {
			public(f.Token, Shared{})
		}
	}
	fmt.Println("DESK_OK")
}
