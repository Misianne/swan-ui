package generationjob

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type member struct{ User, Secret, ID, Digest string }
type fixture struct{ A, B member }

func validFixture(raw []byte) (fixture, bool) {
	var f fixture
	if len(raw) > 1024 || json.Unmarshal(raw, &f) != nil {
		return f, false
	}
	canonical, err := json.Marshal(f)
	if err != nil || !bytes.Equal(canonical, raw) || f.A.ID == f.B.ID || f.A.Digest == f.B.Digest || f.A.User == f.B.User {
		return f, false
	}
	user := regexp.MustCompile(`^generation_[a-f0-9]{24}$`)
	id := regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
	for _, a := range []member{f.A, f.B} {
		if !user.MatchString(a.User) || !digestPattern.MatchString(a.Secret) || !id.MatchString(a.ID) || !digestPattern.MatchString(a.Digest) {
			return f, false
		}
	}
	return f, true
}

func openMember(t *testing.T, ctx context.Context, a member) Session {
	t.Helper()
	cfg, err := pgxpool.ParseConfig("postgres://127.0.0.1:4556/postgres?sslmode=disable&sslrootcert=&sslcert=&sslkey=&passfile=" + url.QueryEscape(os.DevNull))
	if err != nil {
		t.Fatal("invalid mock database settings")
	}
	cfg.MaxConns = 1
	cfg.ConnConfig.Password, cfg.ConnConfig.User = a.Secret, a.User
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "3000", "default_transaction_read_only": "on"}
	cfg.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		var ok bool
		err := conn.QueryRow(ctx, `SELECT current_user::text=$1 AND current_user=session_user
			AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
			AND current_setting('transaction_read_only')='on' AND rolcanlogin AND rolconnlimit=1
			AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
			AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
			AND NOT has_database_privilege(current_database(),'CREATE,TEMP')
			AND NOT has_schema_privilege('public','CREATE')
			AND NOT has_schema_privilege('ops','USAGE') AND NOT has_schema_privilege('main','USAGE')
			AND to_regclass('public.import_batch') IS NOT NULL
			AND has_table_privilege('public.generation_sessions','SELECT')
			AND has_table_privilege('public.generation_drafts','SELECT')
			AND has_table_privilege('public.generation_sources','SELECT')
			AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
				WHERE n.nspname='public' AND c.relkind='v'
				AND (has_any_column_privilege(c.oid,'INSERT,UPDATE') OR has_table_privilege(c.oid,'DELETE')))
			FROM pg_roles r WHERE rolname=current_user`, a.User).Scan(&ok)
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
		t.Fatal("trial role check failed")
	}
	return Session{db, a.Digest, a.ID}
}

func TestGenerationHandoff(t *testing.T) {
	if os.Getenv("SWAN_GENERATION_EXERCISE") != "1" {
		t.Skip("requires isolated generation launcher")
	}
	for _, pair := range os.Environ() {
		name, _, _ := strings.Cut(pair, "=")
		if strings.HasPrefix(strings.ToUpper(name), "PG") || strings.EqualFold(name, "DATABASE_URL") {
			t.Fatal("unexpected database environment")
		}
	}
	in := bufio.NewReaderSize(os.Stdin, 2048)
	line, err := in.ReadSlice('\n')
	f, ok := validFixture(bytes.TrimSuffix(line, []byte("\n")))
	if err != nil || !ok {
		t.Fatal("invalid exercise parameters")
	}
	ctx, stop := context.WithTimeout(t.Context(), 22*time.Second)
	defer stop()
	s, peer := openMember(t, ctx, f.A), openMember(t, ctx, f.B)
	m, q := NewMock(), selection()
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	m.now = func() time.Time { return now }
	defer m.DiscardJobs()

	empty := func(want error) func(View, error) {
		t.Helper()
		return func(v View, err error) {
			t.Helper()
			if err != want || v != (View{}) {
				t.Fatal("guard failed")
			}
		}
	}
	empty(ErrNotFound)(m.Start(ctx, peer, key(0), q))
	empty(ErrConflict)(m.Start(ctx, Session{s.Pool, s.Digest, peer.Expected}, key(0), q))
	empty(ErrUnauthenticated)(m.Start(ctx, Session{s.Pool, peer.Digest, peer.Expected}, key(0), q))

	type observation struct {
		Phase  string `json:"phase"`
		Reason string `json:"reason"`
		Usage  Usage  `json:"usage"`
	}
	var trace []observation
	record := func(v View, err error) View {
		t.Helper()
		if err != nil || v.Task == "" {
			t.Fatal("mock response missing")
		}
		trace = append(trace, observation{v.Phase, v.Reason, v.Usage})
		return v
	}
	start := func(n int) View { t.Helper(); return record(m.Start(ctx, s, key(n), q)) }
	complete := func(v View, result event) {
		t.Helper()
		for _, e := range []event{generate, compile} {
			if _, err := m.step(ctx, s, v.Task, e); err != nil {
				t.Fatal("mock stage failed")
			}
		}
		record(m.step(ctx, s, v.Task, result))
	}
	first := start(0)
	if start(0) != first {
		t.Fatal("start replay drift")
	}
	changed := q
	changed.Goal = "focus"
	empty(ErrConflict)(m.Start(ctx, s, key(0), changed))
	stale := Session{s.Pool, peer.Digest, s.Expected}
	empty(ErrUnauthenticated)(m.Read(ctx, stale, first.Task))
	empty(ErrUnauthenticated)(m.Read(ctx, stale, "missing"))
	empty(ErrNotFound)(m.Read(ctx, peer, first.Task))
	empty(ErrNotFound)(m.Cancel(ctx, peer, first.Task))
	empty(ErrNotFound)(m.Reject(ctx, peer, first.Task))
	end := record(m.Cancel(ctx, s, first.Task))
	if record(m.Cancel(ctx, s, first.Task)) != end || start(0) != end {
		t.Fatal("cancel replay drift")
	}
	timed := start(1)
	now = now.Add(timeout)
	record(m.Read(ctx, s, timed.Task))
	bad := start(2)
	complete(bad, compileFailure)
	if start(2).Task != bad.Task {
		t.Fatal("failed task replay drift")
	}
	retry := start(3)
	if retry.Task == bad.Task {
		t.Fatal("retry reopened old task")
	}
	complete(retry, success)
	record(m.step(ctx, s, retry.Task, success))
	now = now.Add(review)
	record(m.Read(ctx, s, retry.Task))
	last := start(4)
	complete(last, success)
	record(m.Reject(ctx, s, last.Task))
	data, err := json.Marshal(trace)
	if err != nil {
		t.Fatal("invalid observation")
	}
	fmt.Printf("TRACE %s\n", data)

	// Only the Node fixture owner can change the database. Each notification
	// requests a fixed test step, never a statement or connection parameter.
	change := func(name string) {
		t.Helper()
		fmt.Println("STEP " + name)
		line, err := in.ReadSlice('\n')
		if err != nil || !bytes.Equal(line, []byte("ok\n")) {
			t.Fatal("fixture step unavailable")
		}
	}
	now = now.Add(24 * time.Hour)
	for i, c := range []struct {
		name string
		want error
	}{
		{"expired", ErrUnauthenticated}, {"disabled", ErrUnauthenticated},
		{"grant", ErrDenied}, {"paid", ErrDenied}, {"hidden", ErrDenied}, {"author", ErrDenied},
		{"edition", ErrConflict}, {"source", ErrConflict}, {"draft", ErrConflict},
		{"pending", ErrConflict}, {"owner", ErrNotFound}, {"license", ErrDenied},
	} {
		v, err := m.Start(ctx, s, key(100+i), q)
		if err != nil || v.Usage.Used != i+1 {
			t.Fatal("guard setup failed")
		}
		if i%2 == 1 {
			for _, e := range []event{generate, compile, success} {
				if _, err := m.step(ctx, s, v.Task, e); err != nil {
					t.Fatal("guard setup stage failed")
				}
			}
		}
		change(c.name)
		empty(c.want)(m.step(ctx, s, v.Task, generate))
		change("restore")
		out, err := m.Read(ctx, s, v.Task)
		if err != nil {
			t.Fatal("restored session cannot read outcome")
		}
		switch c.want {
		case ErrUnauthenticated:
			if _, err := m.Cancel(ctx, s, v.Task); err != nil {
				t.Fatal("restored owner cannot cancel")
			}
		case ErrDenied:
			if out.Phase != "failed" || out.Reason != "denied" {
				t.Fatal("revocation ignored")
			}
		default:
			if out.Phase != "failed" || out.Reason != "changed" {
				t.Fatal("revision change ignored")
			}
		}
	}
	m.DiscardJobs()
	empty(ErrGone)(m.Start(ctx, s, key(100), q))
	empty(ErrQuota)(m.Start(ctx, s, key(200), q))
	fmt.Println("GENERATION_OK")
}
