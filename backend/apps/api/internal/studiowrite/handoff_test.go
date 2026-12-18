package studiowrite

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
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type login struct{ User, Secret string }
type member struct {
	login
	ID, Digest, Work string
}
type fixture struct {
	A, B     member
	Guest    login
	Scenario string
}

func readFixture(r io.Reader) (fixture, bool) {
	var f fixture
	raw, err := io.ReadAll(io.LimitReader(r, 1537))
	if err != nil || len(raw) > 1536 || json.Unmarshal(raw, &f) != nil {
		return f, false
	}
	canonical, err := json.Marshal(f)
	if err != nil || !bytes.Equal(raw, canonical) || f.A.ID == f.B.ID || f.A.Work == f.B.Work || f.A.Digest == f.B.Digest {
		return f, false
	}
	id := regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$")
	user := regexp.MustCompile("^studio_[a-f0-9]{24}$")
	for _, m := range []member{f.A, f.B} {
		if !id.MatchString(m.ID) || !workID.MatchString(m.Work) || !sessionDigest.MatchString(m.Digest) {
			return f, false
		}
	}
	for _, l := range []login{f.A.login, f.B.login, f.Guest} {
		if !user.MatchString(l.User) || !sessionDigest.MatchString(l.Secret) {
			return f, false
		}
	}
	switch f.Scenario {
	case "denied", "create", "race", "restore", "invalid", "limit", "full", "policy", "parent", "rollback", "revoked",
		"submit", "withdraw", "withdrawRollback", "prune", "inactive", "disabled", "paid", "private":
		return f, true
	}
	return f, false
}

func connect(t *testing.T, ctx context.Context, l login, guest bool) *pgxpool.Pool {
	t.Helper()
	cfg, err := pgxpool.ParseConfig("postgres://127.0.0.1:4556/postgres?sslmode=disable&sslrootcert=&sslcert=&sslkey=&passfile=" + url.QueryEscape(os.DevNull))
	if err != nil {
		t.Fatal("invalid connection settings")
	}
	cfg.MaxConns = 2
	cfg.ConnConfig.Password, cfg.ConnConfig.User = l.Secret, l.User
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "8000", "lock_timeout": "6000"}
	cfg.AfterConnect = func(ctx context.Context, c *pgx.Conn) error {
		var ok bool
		err := c.QueryRow(ctx, `SELECT current_user::text=$1 AND session_user=current_user
            AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
            AND rolcanlogin AND rolconnlimit=2
            AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
            AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
            AND NOT has_database_privilege(current_database(),'CREATE,TEMP')
            AND NOT has_schema_privilege('public','CREATE')
            AND to_regclass('public.import_batch') IS NOT NULL
            AND row_security_active('main.accounts') AND row_security_active('main.sessions')
            AND row_security_active('ops.works') AND row_security_active('ops.studio_history')
            AND row_security_active('ops.audit') AND row_security_active('ops.people')
            AND NOT has_column_privilege('main.accounts','password_hash','SELECT,UPDATE')
            AND NOT has_any_column_privilege('main.sessions','INSERT,UPDATE')
            AND NOT has_any_column_privilege('ops.editions','SELECT,UPDATE,INSERT')
            AND NOT has_table_privilege('ops.editions','DELETE')
            AND NOT has_column_privilege('ops.works','owner','UPDATE')
            AND has_column_privilege('ops.works','code','SELECT')<>$2
            AND has_column_privilege('ops.studio_history','code','SELECT')<>$2
            AND has_column_privilege('main.sessions','digest','SELECT')<>$2
            AND has_column_privilege('ops.studio_public_code','code','SELECT')=$2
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

func TestStudioHandoff(t *testing.T) {
	if os.Getenv("SWAN_STUDIO_EXERCISE") != "1" {
		t.Skip("requires the isolated Studio launcher")
	}
	for _, pair := range os.Environ() {
		name, _, _ := strings.Cut(pair, "=")
		if strings.HasPrefix(strings.ToUpper(name), "PG") || strings.EqualFold(name, "DATABASE_URL") {
			t.Fatal("unexpected database environment")
		}
	}
	f, ok := readFixture(os.Stdin)
	if !ok {
		t.Fatal("invalid studio fixture")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 22*time.Second)
	defer cancel()
	a, b, g := connect(t, ctx, f.A.login, false), connect(t, ctx, f.B.login, false), connect(t, ctx, f.Guest, true)
	sa, sb := Session{f.A.Digest, f.A.ID}, Session{f.B.Digest, f.B.ID}
	id := f.A.Work
	check := func(ok bool) {
		t.Helper()
		if !ok {
			t.Fatal("unexpected studio outcome")
		}
	}
	apply := func(e Edit, want error) Result {
		t.Helper()
		result, err := Change(ctx, a, sa, e)
		check(err == want && (err == nil && result.Version == e.Version+1 || err != nil && result == (Result{})))
		return result
	}
	read := func(version int64) Draft {
		t.Helper()
		d, err := Read(ctx, a, sa, id)
		check(err == nil && d.Version == version && d.ID == id)
		return d
	}
	public := func(id string, edition int64, ai bool, want string) {
		t.Helper()
		code, err := PublicCode(ctx, g, id, edition, ai)
		check(code == want && (want == "" && err == ErrNotFound || want != "" && err == nil))
	}
	draft := Work{Format: "code", License: "MIT", Credit: "Maker A", Title: "Edited", Description: "Nested project", Tags: "UI，UI  示例"}
	remix := draft
	remix.Origin, remix.Author, remix.Source, remix.Changes = "remix", "Maker B", parentPrefix+f.B.Work, "Updated badge"
	remix.OriginalLicense, remix.OriginalEdition = "CC0", 999
	submit := Edit{ID: id, Version: 4, Action: "submit", Work: remix, Code: bundle("Pending"), Rights: true, ParentEdition: 202}
	switch f.Scenario {
	case "denied":
		_, err := Read(ctx, b, sb, id)
		check(err == ErrNotFound)
		_, err = Read(ctx, b, sa, id)
		check(err == ErrUnauthenticated)
		_, err = Change(ctx, a, Session{sa.Digest, sb.Expected}, Edit{Action: "save", Work: draft})
		check(err == ErrConflict)
		apply(Edit{Action: "save", ID: f.B.Work, Version: 1, Work: draft}, ErrNotFound)
		apply(Edit{Action: "withdraw", ID: id, Version: 1}, ErrConflict)
		public(id, 102, false, "")
		public(f.B.Work, 202, true, "")
		public(f.B.Work, 202, false, bundle("Approved B"))
	case "create":
		out := apply(Edit{Action: "save", Work: draft, Code: bundle("New")}, nil)
		check(out.Status == "draft" && workID.MatchString(out.ID))
		d, err := Read(ctx, a, sa, out.ID)
		check(err == nil && d.Code == bundle("New") && d.Creator == read(1).Creator && !d.Picture)
		apply(Edit{Action: "submit", ID: out.ID, Version: 1, Work: draft, Code: d.Code, Rights: true}, ErrInvalid)
		public(out.ID, 101, false, "")
	case "race":
		started := make(chan struct{})
		type answer struct {
			label string
			r     Result
			err   error
		}
		results := make(chan answer, 2)
		for _, label := range []string{"Blue", "Green"} {
			go func() {
				<-started
				r, err := Change(ctx, a, sa, Edit{ID: id, Action: "save", Version: 1, Work: draft, Code: bundle(label)})
				results <- answer{label, r, err}
			}()
		}
		close(started)
		winner, loser := <-results, <-results
		if winner.err != nil {
			winner, loser = loser, winner
		}
		check(winner.err == nil && loser.err == ErrConflict && loser.r == (Result{}) && read(2).Code == bundle(winner.label))
		apply(Edit{ID: id, Action: "restore", Version: 1, Revision: 1}, ErrConflict)
	case "restore":
		d := read(2)
		check(d.CoverStatus == "stale")
		entries, err := History(ctx, a, sa, id)
		check(err == nil && len(entries) == 1 && entries[0] == (Revision{1, 10, "code"}))
		code, err := ReadRevision(ctx, a, sa, id, 1)
		check(err == nil && code == bundle("Approved A"))
		code, err = ReadRevision(ctx, b, sb, id, 1)
		check(err == ErrNotFound && code == "")
		apply(Edit{ID: id, Version: 2, Action: "restore", Revision: 1, Work: remix, Code: "ignored", Rights: true}, nil)
		restored := read(3)
		check(restored.Work == d.Work && restored.Code == bundle("Approved A") && restored.CoverStatus == "preview")
		draft.Title = "Renamed"
		apply(Edit{ID: id, Version: 3, Action: "save", Work: draft, Code: restored.Code}, nil)
		entries, err = History(ctx, a, sa, id)
		check(err == nil && len(entries) == 2 && entries[0].Version == 2)
	case "invalid":
		for _, bad := range []func(*Edit){
			func(e *Edit) { e.Work.License = "CC0" }, func(e *Edit) { e.Work.Author = "False" },
			func(e *Edit) { e.Rights = false }, func(e *Edit) { e.Work.Changes = " " },
		} {
			e := submit
			bad(&e)
			apply(e, ErrInvalid)
		}
		e := submit
		e.ParentEdition = 201
		apply(e, ErrConflict)
		e.Work.Source = parentPrefix + id
		e.ParentEdition = 101
		apply(e, ErrConflict)
	case "private":
		public(f.B.Work, 202, false, "")
		apply(submit, ErrConflict)
	case "paid":
		apply(submit, ErrForbidden)
	case "limit":
		apply(submit, ErrLimit)
	case "full":
		apply(Edit{Action: "save", Work: draft, Code: bundle("Extra")}, ErrLimit)
	case "policy":
		apply(submit, ErrForbidden)
	case "rollback":
		apply(submit, ErrUnavailable)
	case "revoked":
		apply(submit, ErrUnauthenticated)
	case "parent":
		apply(submit, ErrConflict)
	case "submit":
		apply(submit, nil)
		d := read(5)
		check(d.Status == "pending" && d.Code == submit.Code && d.Work.OriginalLicense == "MIT" && d.Work.OriginalEdition == 202)
		apply(submit, ErrConflict)
		apply(Edit{Action: "save", ID: id, Version: 5, Work: draft}, ErrConflict)
		apply(Edit{Action: "restore", ID: id, Version: 5, Revision: 1}, ErrConflict)
		public(id, d.Updated, false, "")
	case "withdrawRollback":
		apply(Edit{ID: id, Version: 5, Action: "withdraw"}, ErrUnavailable)
		check(read(5).Status == "pending")
	case "withdraw":
		e := Edit{ID: id, Version: 5, Action: "withdraw"}
		apply(e, nil)
		apply(e, ErrConflict)
		check(read(6).Status == "draft")
	case "prune":
		for v := 6; v < 18; v++ {
			apply(Edit{ID: id, Version: int64(v), Action: "save", Work: draft, Code: bundle(strconv.Itoa(v))}, nil)
		}
		entries, err := History(ctx, a, sa, id)
		check(err == nil && len(entries) == 10 && entries[0].Version == 17 && entries[9].Version == 8)
		code, err := ReadRevision(ctx, a, sa, id, 7)
		check(code == "" && err == ErrNotFound)
	case "inactive", "disabled":
		d, err := Read(ctx, a, sa, id)
		check(err == ErrUnauthenticated && d == (Draft{}))
		apply(submit, ErrUnauthenticated)
	}
	if f.Scenario == "disabled" {
		public(id, 101, false, "")
	} else {
		public(id, 101, true, bundle("Approved A"))
	}
	fmt.Println("STUDIO_OK")
}
