package socialwrite

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// The installed binaries, address and SQL are fixed. Only fresh local login
// details and bounded synthetic inputs can come from the parent process.
type fixture struct {
	User, Secret, Token, Expected string
	Request                       Request
	Concurrent                    bool
}

func readFixture(input io.Reader) (fixture, bool) {
	var f fixture
	buf, err := io.ReadAll(io.LimitReader(input, 8193))
	if err != nil || len(buf) > 8192 {
		return f, false
	}
	decoder := json.NewDecoder(bytes.NewReader(buf))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&f) != nil || decoder.Decode(&struct{}{}) != io.EOF {
		return f, false
	}
	if !regexp.MustCompile(`^social_[a-f0-9]{24}$`).MatchString(f.User) ||
		!regexp.MustCompile(`^[a-f0-9]{64}$`).MatchString(f.Secret) {
		return f, false
	}
	if f.Token != "" {
		b, err := base64.RawURLEncoding.Strict().DecodeString(f.Token)
		if err != nil || len(b) != 32 || len(f.Token) != 43 {
			return f, false
		}
	}
	if f.Expected != "" && f.Expected != "fan" && f.Expected != "author" {
		return f, false
	}
	switch f.Request.Action {
	case "creator", "network", "profile", "follow", "inbox", "read", "readAll", "delete":
		return f, !f.Concurrent || f.Request.Action == "follow"
	}
	return f, false
}

func verifyRole(ctx context.Context, conn *pgx.Conn) error {
	var ok bool
	err := conn.QueryRow(ctx, `SELECT current_user=session_user AND current_user::text=$1
		AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
		AND rolcanlogin AND rolconnlimit=3
		AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
		AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
		AND NOT has_database_privilege(current_database(),'CREATE,TEMP') AND NOT has_schema_privilege('public','CREATE')
		AND to_regclass('public.import_batch') IS NOT NULL
		AND (SELECT count(*)=1 FROM ops.social_principal WHERE owner IN ('fan','author'))
		AND row_security_active('main.sessions') AND row_security_active('ops.profiles')
		AND row_security_active('ops.profile_growth') AND row_security_active('ops.badges')
		AND row_security_active('ops.follows') AND row_security_active('ops.social_notices') AND row_security_active('ops.inbox')
		AND NOT has_column_privilege('main.accounts','password_hash','SELECT')
		AND NOT has_any_column_privilege('main.sessions','INSERT,UPDATE')
		AND NOT has_table_privilege('main.sessions','DELETE')
		AND NOT has_any_column_privilege('ops.works','SELECT')
		AND NOT has_any_column_privilege('ops.editions','SELECT')
		AND NOT has_column_privilege('ops.inbox','text','UPDATE')
		FROM pg_roles r WHERE rolname=current_user`, conn.Config().User).Scan(&ok)
	if err != nil || !ok {
		return errors.New("invalid temporary role")
	}
	return nil
}

func TestSocialHandoff(t *testing.T) {
	if os.Getenv("SWAN_SOCIAL_EXERCISE") != "1" {
		t.Skip("temporary social exercise only")
	}
	for _, env := range os.Environ() {
		k, _, _ := strings.Cut(env, "=")
		if strings.HasPrefix(strings.ToUpper(k), "PG") || strings.EqualFold(k, "DATABASE_URL") {
			t.Fatal("unexpected database configuration")
		}
	}
	f, valid := readFixture(os.Stdin)
	if !valid {
		t.Fatal("invalid fixture")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	cfg, err := pgxpool.ParseConfig("postgres://127.0.0.1:4556/postgres?sslmode=disable&sslcert=&sslkey=&sslrootcert=&passfile=" + url.QueryEscape(os.DevNull))
	if err != nil {
		t.Fatal("invalid temporary database")
	}
	cfg.MaxConns = 2
	cfg.ConnConfig.Password, cfg.ConnConfig.User = f.Secret, f.User
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "8000", "lock_timeout": "5000"}
	cfg.AfterConnect = verifyRole
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("pool unavailable")
	}
	defer db.Close()
	if db.Ping(ctx) != nil {
		t.Fatal("role check failed")
	}
	r := f.Request
	r.Token, r.Expected = f.Token, f.Expected
	n := 1
	if f.Concurrent {
		n = 2
	}
	out := make([]Outcome, n)
	var group sync.WaitGroup
	start := make(chan struct{})
	for i := range out {
		group.Go(func() { <-start; out[i] = Apply(ctx, db, r) })
	}
	close(start)
	group.Wait()
	b, err := json.Marshal(out)
	if err != nil {
		t.Fatal("projection failed")
	}
	// Only the parent process consumes these synthetic results over its
	// private pipe. No database errors or credentials are returned.
	fmt.Printf("SOCIAL %s\n", b)
}

func TestFixtureBoundary(t *testing.T) {
	var material [44]byte
	if _, err := rand.Read(material[:]); err != nil {
		t.Fatal("fixture unavailable")
	}
	f := fixture{Request: Request{Action: "creator"}}
	f.Secret, f.User = hex.EncodeToString(material[:32]), "social_"+hex.EncodeToString(material[32:])
	b, _ := json.Marshal(f)
	if _, ok := readFixture(bytes.NewReader(b)); !ok {
		t.Fatal("valid fixture")
	}
	for _, raw := range []string{string(b) + "{}", strings.Repeat(" ", 8200) + string(b), strings.Replace(string(b), "creator", "admin", 1),
		strings.Replace(string(b), "social_", "another_", 1), `{"Host":"other",` + string(b[1:])} {
		if _, ok := readFixture(strings.NewReader(raw)); ok {
			t.Fatal("accepted unrelated fixture")
		}
	}
}
