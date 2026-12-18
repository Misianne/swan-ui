package authsession

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	fixtureOrigin = "https://session.example.test"
	fixtureCookie = "swan_exercise"
	passField     = "Password"
)

type sessionAttempt struct {
	Op, Name, Password, Invitation, Consent, Token, Account string
}

type sessionFixture struct {
	user, secret string
	attempts     []sessionAttempt
}

// The pipe accepts exactly one small object. Unlike ordinary struct decoding,
// require case-sensitive keys, reject duplicates and reject null strings.
func fixtureObject(d *json.Decoder, fields map[string]*string, attempts *[]sessionAttempt) bool {
	if start, _ := d.Token(); start != json.Delim('{') {
		return false
	}
	for d.More() {
		key, _ := d.Token()
		if key == "Attempt" && attempts != nil {
			if start, _ := d.Token(); start != json.Delim('[') || *attempts != nil {
				return false
			}
			for d.More() {
				var a sessionAttempt
				if len(*attempts) == 2 || !fixtureObject(d, map[string]*string{
					"Op": &a.Op, "Name": &a.Name, passField: &a.Password, "Invitation": &a.Invitation,
					"Consent": &a.Consent, "Token": &a.Token, "Account": &a.Account,
				}, nil) {
					return false
				}
				switch a.Op {
				case "register", "login", "me", "logout", "flow":
				default:
					return false
				}
				if (&http.Cookie{Name: fixtureCookie, Value: a.Token}).Valid() != nil {
					return false
				}
				*attempts = append(*attempts, a)
			}
			if end, _ := d.Token(); end != json.Delim(']') || len(*attempts) == 0 {
				return false
			}
			continue
		}
		name, ok := key.(string)
		field := fields[name]
		if !ok || field == nil {
			return false
		}
		raw, _ := d.Token()
		value, ok := raw.(string)
		if !ok {
			return false
		}
		*field = value
		delete(fields, name)
	}
	end, _ := d.Token()
	return end == json.Delim('}')
}

func readSessionFixture(in io.Reader) (sessionFixture, bool) {
	var f sessionFixture
	buf, err := io.ReadAll(io.LimitReader(in, 16385))
	if err != nil || len(buf) > 16384 || !utf8.Valid(buf) {
		return f, false
	}
	d := json.NewDecoder(bytes.NewReader(buf))
	const databaseKey = "Secret"
	if !fixtureObject(d, map[string]*string{"User": &f.user, databaseKey: &f.secret}, &f.attempts) {
		return f, false
	}
	_, err = d.Token()
	return f, err == io.EOF && len(f.attempts) > 0 &&
		regexp.MustCompile(`^auth_[a-f0-9]{24}$`).MatchString(f.user) &&
		regexp.MustCompile(`^[a-f0-9]{64}$`).MatchString(f.secret)
}

// Recheck every pooled connection, including the second concurrent writer.
func checkSessionWriter(parent context.Context, conn *pgx.Conn) error {
	ctx, cancel := context.WithTimeout(parent, 3*time.Second)
	defer cancel()
	var limited bool
	err := conn.QueryRow(ctx, `SELECT current_user::text=$1 AND session_user=current_user
		AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
		AND rolcanlogin AND rolconnlimit=3
		AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
		AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
		AND NOT has_database_privilege(current_database(), 'CREATE,TEMP')
		AND NOT has_schema_privilege('public','CREATE')
		AND to_regclass('public.import_batch') IS NOT NULL
		AND row_security_active('main.accounts') AND row_security_active('main.sessions')
		AND row_security_active('ops.people') AND row_security_active('ops.invitation_batches')
		AND row_security_active('ops.consents')
		AND NOT has_any_column_privilege('main.accounts','UPDATE')
		AND NOT has_any_column_privilege('main.sessions','UPDATE')
		AND NOT has_column_privilege('ops.people','role','INSERT,UPDATE')
		AND NOT has_column_privilege('ops.staff_access','roles','SELECT,INSERT,UPDATE')
		AND NOT has_table_privilege('ops.staff_access','DELETE')
		AND NOT has_any_column_privilege('ops.settings','UPDATE')
		AND NOT has_any_column_privilege('ops.member_recovery','SELECT')
		FROM pg_roles r WHERE rolname=current_user`, conn.Config().User).Scan(&limited)
	if err != nil || !limited {
		return errors.New("unverified synthetic session writer")
	}
	return nil
}

func openSessionFixture(ctx context.Context, f sessionFixture) (*pgxpool.Pool, error) {
	// The launcher supplies a clean environment and no DSN or file paths.
	for _, pair := range os.Environ() {
		key, _, _ := strings.Cut(pair, "=")
		if strings.HasPrefix(strings.ToUpper(key), "PG") || strings.EqualFold(key, "DATABASE_URL") {
			return nil, errors.New("unexpected database configuration")
		}
	}
	cfg, err := pgxpool.ParseConfig("postgres://127.0.0.1:4556/postgres?sslmode=disable&sslrootcert=&sslcert=&sslkey=&passfile=" + url.QueryEscape(os.DevNull))
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 2
	cfg.ConnConfig.Password, cfg.ConnConfig.User = f.secret, f.user
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "8000", "lock_timeout": "6000"}
	cfg.AfterConnect = checkSessionWriter
	return pgxpool.NewWithConfig(ctx, cfg)
}

// Only these two exported fields are returned to the parent process. Identity
// and cookies stay in this process for comparison with the next /api/me.
type sessionReply struct {
	Status   int
	Member   bool
	id, name string
}

type sessionClient struct {
	ctx         context.Context
	handler     http.Handler
	cookieValue string
}

func (c *sessionClient) call(op string, a sessionAttempt) sessionReply {
	method := http.MethodPost
	var data []byte
	if op == "me" {
		method = http.MethodGet
	} else if op == "register" || op == "login" {
		data, _ = json.Marshal(struct {
			Name       string `json:"name"`
			Password   string `json:"password"`
			Invitation string `json:"invitation"`
			Consent    string `json:"consent"`
		}{a.Name, a.Password, a.Invitation, a.Consent})
	}
	r := httptest.NewRequestWithContext(c.ctx, method, fixtureOrigin+"/api/"+op, bytes.NewReader(data))
	r.Header.Set("Origin", fixtureOrigin)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if data != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	if c.cookieValue != "" {
		r.AddCookie(&http.Cookie{Name: fixtureCookie, Value: c.cookieValue})
	}
	if a.Account != "" {
		r.Header.Set("X-Swan-Account", a.Account)
	}
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)
	resp := w.Result()
	defer resp.Body.Close()
	if resp.Header.Get("Cache-Control") != "no-store" || resp.Header.Get("Content-Type") != "application/json; charset=utf-8" ||
		!json.Valid(w.Body.Bytes()) {
		return sessionReply{}
	}
	set := resp.Header.Values("Set-Cookie")
	if w.Code != 200 {
		var msg map[string]string
		if len(set) != 0 || w.Code < 400 || w.Code > 599 || json.Unmarshal(w.Body.Bytes(), &msg) != nil ||
			len(msg) != 1 || msg["error"] == "" {
			return sessionReply{}
		}
		return sessionReply{Status: w.Code}
	}
	if op == "me" {
		if len(set) != 0 {
			return sessionReply{}
		}
	} else {
		cookies := resp.Cookies()
		if len(set) != 1 || len(cookies) != 1 {
			return sessionReply{}
		}
		cookie := cookies[0]
		if cookie.Name != fixtureCookie || cookie.Domain != "" || cookie.Path != "/api" ||
			!cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteStrictMode {
			return sessionReply{}
		}
		if op == "logout" {
			if cookie.Value != "" || cookie.MaxAge != -1 {
				return sessionReply{}
			}
		} else {
			raw, err := base64.RawURLEncoding.Strict().DecodeString(cookie.Value)
			if err != nil || len(raw) != 32 || cookie.Value == c.cookieValue || cookie.MaxAge != 1209600 {
				return sessionReply{}
			}
		}
		c.cookieValue = cookie.Value
	}
	if (op == "logout" || op == "me") && w.Body.String() == `{"user":null}` {
		return sessionReply{Status: 200}
	}
	var view struct {
		User  *User
		State struct {
			Saved, Recent, Resources []string
			Preferences              map[string]bool
		}
	}
	dec := json.NewDecoder(w.Body)
	dec.DisallowUnknownFields()
	if op == "logout" || dec.Decode(&view) != nil || view.User == nil {
		return sessionReply{}
	}
	u, state := view.User, view.State
	if u.ID == "" || u.Name == "" || u.Staff || u.Roles == nil || len(u.Roles) != 0 ||
		u.Permissions == nil || len(u.Permissions) != 0 || state.Saved == nil || state.Recent == nil ||
		!slices.Equal(state.Resources, []string{"glass", "studio"}) || state.Preferences == nil {
		return sessionReply{}
	}
	return sessionReply{Status: 200, Member: true, id: u.ID, name: u.Name}
}

func (c *sessionClient) signIn(op string, a sessionAttempt) sessionReply {
	result := c.call(op, a)
	if result.Status != 200 {
		return result
	}
	display, login, ok := normalizeName(a.Name)
	_, actual, valid := normalizeName(result.name)
	if !ok || !valid || login != actual || op == "register" && display != result.name ||
		c.call("me", sessionAttempt{}) != result {
		return sessionReply{}
	}
	return result
}

func (c *sessionClient) run(a sessionAttempt) sessionReply {
	switch a.Op {
	case "me", "logout":
		return c.call(a.Op, a)
	case "login", "register":
		return c.signIn(a.Op, a)
	}
	first := c.signIn("register", a)
	old := c.cookieValue
	guest := sessionReply{Status: 200}
	if !first.Member || c.call("logout", sessionAttempt{Account: first.id}) != guest {
		return sessionReply{}
	}
	// Replay the old cookie to verify server-side revocation before relogin.
	c.cookieValue = old
	if c.call("me", sessionAttempt{}) != guest {
		return sessionReply{}
	}
	c.cookieValue = ""
	if c.signIn("login", a) != first || c.cookieValue == old {
		return sessionReply{}
	}
	return first
}

func runSessionAttempts(ctx context.Context, h http.Handler, attempts []sessionAttempt) []sessionReply {
	out := make([]sessionReply, len(attempts))
	start := make(chan struct{})
	var ready, done sync.WaitGroup
	ready.Add(len(attempts))
	for i, a := range attempts {
		done.Go(func() {
			defer func() {
				if recover() != nil {
					out[i] = sessionReply{}
				}
			}()
			c := sessionClient{ctx, h, a.Token}
			ready.Done()
			<-start
			out[i] = c.run(a)
		})
	}
	ready.Wait()
	close(start)
	done.Wait()
	return out
}

// Run only in the isolated child launched by session-runner.mjs. No listener
// is opened and diagnostic output must not include credentials or driver errors.
func TestSessionHandoff(t *testing.T) {
	if os.Getenv("SWAN_SESSION_EXERCISE") != "1" {
		t.Skip("requires the temporary session fixture")
	}
	f, ok := readSessionFixture(os.Stdin)
	if !ok {
		t.Fatal("invalid session fixture input")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 24*time.Second)
	defer cancel()
	db, err := openSessionFixture(ctx, f)
	if err != nil {
		t.Fatal("temporary database configuration failed")
	}
	defer db.Close()
	if db.Ping(ctx) != nil {
		t.Fatal("temporary session writer verification failed")
	}
	store, err := NewStore(db, "2026-12-15.1")
	if err != nil {
		t.Fatal("temporary session store unavailable")
	}
	h, err := NewHandler(store, fixtureOrigin, fixtureCookie)
	if err != nil {
		t.Fatal("temporary session handler unavailable")
	}
	out := runSessionAttempts(ctx, h, f.attempts)
	for _, reply := range out {
		if reply.Status == 0 || ctx.Err() != nil {
			t.Fatal("session response verification failed")
		}
	}
	buf, err := json.Marshal(out)
	if err != nil {
		t.Fatal("session fixture result unavailable")
	}
	fmt.Println("SESSION_OUTCOMES", string(buf))
}

func TestSessionFixtureProtocol(t *testing.T) {
	prefix := `{"User":"auth_` + strings.Repeat("a", 24) + `","Secret":"` + strings.Repeat("b", 64) + `",`
	valid := prefix + `"Attempt":[{"Op":"flow","Name":"Member","Password":"` + samplePass + `","Consent":"current"}]}`
	for _, invalid := range []string{
		valid + "{}", valid + strings.Repeat(" ", 16384),
		strings.Replace(valid, "auth_", "other_", 1),
		strings.Replace(valid, passField, strings.ToLower(passField), 1),
		prefix + `"DSN":"other","Attempt":[{"Op":"me"}]}`,
		prefix + `"Attempt":[{"Op":"login","Op":"me"}]}`,
		prefix + `"Attempt":[{"Op":"me","Token":null}]}`,
		prefix + `"Attempt":[{"Op":"me"},{"Op":"me"},{"Op":"me"}]}`,
	} {
		if _, ok := readSessionFixture(strings.NewReader(invalid)); ok {
			t.Fatal("invalid pipe input accepted")
		}
	}
	f, ok := readSessionFixture(strings.NewReader(valid))
	if !ok {
		t.Fatal("fixture input rejected")
	}
	var calls []string
	var active, revoked string
	store := fakeSessionBackend(func(op string, req Request) Outcome {
		calls = append(calls, op)
		session := syntheticSession()
		session.State = json.RawMessage(initialState)
		switch op {
		case "register", "login":
			if req.Name != "Member" || req.Password != samplePass || req.Consent != "current" {
				return Outcome{}
			}
			active = base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{byte(len(calls))}, 32))
			session.Token = active
			return session
		case "logout":
			if req.Expected == session.User.ID && req.Token == active {
				revoked, active = active, ""
				return Outcome{Status: 200}
			}
		case "me":
			if req.Token != "" && req.Token == active {
				return session
			}
			if req.Token != "" && req.Token == revoked {
				return Outcome{Status: 200}
			}
		}
		return Outcome{}
	})
	h, err := NewHandler(store, fixtureOrigin, fixtureCookie)
	if err != nil {
		t.Fatal("fixture handler unavailable")
	}
	buf, err := json.Marshal(runSessionAttempts(t.Context(), h, f.attempts))
	if err != nil || string(buf) != `[{"Status":200,"Member":true}]` ||
		strings.Join(calls, ",") != "register,me,logout,me,login,me" {
		t.Fatal("unexpected session flow or output shape")
	}
}
