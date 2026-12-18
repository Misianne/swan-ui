package memberlife

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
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

const (
	trialName  = "Member342"
	trialEmail = "member342@example.test"
	trialPeer  = "127.0.0.1"
)

type memberFixture struct {
	User, Secret, Scenario, ID, Token, Password, Next string
}

// The launcher sends a canonical, bounded object via stdin. Re-encoding also
// rejects duplicate keys, case variants, nulls, extra fields and trailing data.
func readMemberFixture(in io.Reader) (memberFixture, bool) {
	var f memberFixture
	buf, err := io.ReadAll(io.LimitReader(in, 1025))
	if err != nil || len(buf) > 1024 || json.Unmarshal(buf, &f) != nil {
		return f, false
	}
	canonical, err := json.Marshal(f)
	raw, decodeErr := base64.RawURLEncoding.Strict().DecodeString(f.Token)
	hex := regexp.MustCompile(`^[a-f0-9]{64}$`)
	valid := err == nil && bytes.Equal(buf, canonical) && decodeErr == nil && len(f.Token) == 43 && len(raw) == 32 &&
		regexp.MustCompile(`^member_[a-f0-9]{24}$`).MatchString(f.User) &&
		regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`).MatchString(f.ID) &&
		hex.MatchString(f.Secret) && hex.MatchString(f.Password) && hex.MatchString(f.Next)
	switch f.Scenario {
	case "denied", "inactive", "mailRollback", "bind", "passwordRollback", "password", "expiredCode", "reset",
		"blocked", "close", "expiredClose", "restore", "tokenRestore":
		return f, valid
	}
	return f, false
}

func verifyMemberWriter(ctx context.Context, conn *pgx.Conn) error {
	var ok bool
	err := conn.QueryRow(ctx, `SELECT current_user::text=$1 AND session_user=current_user
		AND current_database()='postgres' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=4556
		AND rolcanlogin AND rolconnlimit=3
		AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
		AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
		AND NOT has_database_privilege(current_database(),'CREATE,TEMP')
		AND NOT has_schema_privilege('public','CREATE')
		AND to_regclass('public.import_batch') IS NOT NULL
		AND row_security_active('main.accounts') AND row_security_active('main.sessions')
		AND row_security_active('ops.people') AND row_security_active('ops.emails')
		AND row_security_active('ops.member_recovery') AND row_security_active('ops.deletion_requests')
		AND row_security_active('ops.deletion_secrets') AND row_security_active('ops.audit')
		AND row_security_active('ops.inbox')
		AND NOT has_table_privilege('main.accounts','DELETE')
		AND NOT has_column_privilege('main.accounts','login','UPDATE')
		AND NOT has_any_column_privilege('main.sessions','INSERT,UPDATE')
		AND NOT has_column_privilege('ops.people','role','INSERT,UPDATE')
		AND NOT has_column_privilege('ops.member_recovery','digest','SELECT')
		AND NOT has_any_column_privilege('ops.staff_access','INSERT,UPDATE')
		AND NOT has_any_column_privilege('ops.audit','SELECT')
		FROM pg_roles r WHERE rolname=current_user`, conn.Config().User).Scan(&ok)
	if err != nil || !ok {
		return errors.New("unverified synthetic member writer")
	}
	return nil
}

func openMemberFixture(ctx context.Context, f memberFixture) (*pgxpool.Pool, error) {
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
	cfg.ConnConfig.Password, cfg.ConnConfig.User = f.Secret, f.User
	cfg.ConnConfig.ConnectTimeout = 3 * time.Second
	cfg.ConnConfig.RuntimeParams = map[string]string{"search_path": "pg_catalog", "statement_timeout": "8000", "lock_timeout": "6000"}
	cfg.AfterConnect = verifyMemberWriter
	return pgxpool.NewWithConfig(ctx, cfg)
}

func trialStatus(t *testing.T, out Outcome, status int) {
	t.Helper()
	if out.Status != status || status == 200 && !out.OK ||
		status != 200 && (out.Message == "" || out != (Outcome{Status: status, Message: out.Message})) {
		t.Fatal("unexpected response")
	}
}

// No HTTP listener or transport. An entire issue/consume flow shares the same
// store so that tests exercise the in-memory proof guard with real SQL writes.
func TestMemberHandoff(t *testing.T) {
	if os.Getenv("SWAN_MEMBER_EXERCISE") != "1" {
		t.Skip("requires the temporary member fixture")
	}
	f, ok := readMemberFixture(os.Stdin)
	if !ok {
		t.Fatal("invalid member fixture")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 24*time.Second)
	defer cancel()
	db, err := openMemberFixture(ctx, f)
	if err != nil {
		t.Fatal("temporary database unavailable")
	}
	defer db.Close()
	if db.Ping(ctx) != nil {
		t.Fatal("temporary writer verification failed")
	}
	mail := make(chan Delivery, 8)
	s, err := NewStore(db, func(d Delivery) { mail <- d })
	if err != nil {
		t.Fatal("temporary store unavailable")
	}
	now := time.Now()
	s.now = func() time.Time { return now }
	issuedReply := Outcome{Status: 200, OK: true, Expires: 600, Resend: 60}
	receive := func(out Outcome, action string) string {
		t.Helper()
		if out != issuedReply || len(mail) != 1 {
			t.Fatal("expected exactly one simulated message")
		}
		d := <-mail
		if d.Action != action || d.Address != trialEmail || !regexp.MustCompile(`^[0-9]{6}$`).MatchString(d.Code) {
			t.Fatal("unexpected simulated message")
		}
		return d.Code
	}
	silent := func(out Outcome) {
		t.Helper()
		if out != issuedReply || len(mail) != 0 {
			t.Fatal("public reply or delivery disclosed a match")
		}
	}
	signed := func(action string) Request {
		key, pw := f.Token, f.Password
		return Request{Action: action, Expected: f.ID, Peer: trialPeer, Token: key, Password: pw}
	}
	change := signed("password")
	change.Next = f.Next
	bind := signed("bindCode")
	bind.Address = strings.ToUpper(trialEmail)
	request := Request{Action: "request", Peer: trialPeer, Address: trialEmail}
	restore := Request{Action: "cancelCloseCode", Peer: trialPeer, Address: trialEmail, Name: trialName}
	switch f.Scenario {
	case "denied":
		same := change
		same.Next = f.Password
		trialStatus(t, s.Member(ctx, same), 400)
		same.Password, same.Next = f.Next, f.Next
		trialStatus(t, s.Member(ctx, same), 403)
		wrong := bind
		wrong.Expected = ""
		trialStatus(t, s.Member(ctx, wrong), 409)
		wrong.Expected = "outside"
		trialStatus(t, s.Member(ctx, wrong), 409)
		wrong = bind
		wrong.Password, wrong.Next = f.Next, ""
		trialStatus(t, s.Member(ctx, wrong), 403)
		wrong = bind
		wrong.Address = "outside@example.test"
		trialStatus(t, s.Member(ctx, wrong), 409)
	case "inactive":
		trialStatus(t, s.Member(ctx, change), 401)
		silent(s.Reset(ctx, request))
	case "mailRollback":
		trialStatus(t, s.Member(ctx, bind), 503)
	case "bind":
		code := receive(s.Member(ctx, bind), "bind")
		bind.Action, bind.Code = "bind", code
		out := s.Member(ctx, bind)
		trialStatus(t, out, 200)
		if out.Address != trialEmail || out.Verified <= 0 || out.SignedOut {
			t.Fatal("binding result missing")
		}
		trialStatus(t, s.Member(ctx, bind), 400)
	case "passwordRollback":
		trialStatus(t, s.Member(ctx, change), 503)
	case "password":
		if s.Member(ctx, change) != (Outcome{Status: 200, OK: true, SignedOut: true}) {
			t.Fatal("password change did not sign out")
		}
		trialStatus(t, s.Member(ctx, bind), 401)
	case "expiredCode", "reset":
		silent(s.Reset(ctx, Request{Action: "request", Peer: trialPeer, Address: "missing@example.test"}))
		code := receive(s.Reset(ctx, request), "reset")
		reset := Request{Action: "reset", Peer: trialPeer, Address: trialEmail}
		reset.Password, reset.Code = f.Next, code
		if f.Scenario == "expiredCode" {
			trialStatus(t, s.Reset(ctx, request), 429)
			wrong := reset
			wrong.Code = string('0'+(code[0]-'0'+1)%10) + code[1:]
			trialStatus(t, s.Reset(ctx, wrong), 400)
			now = now.Add(10 * time.Minute)
			trialStatus(t, s.Reset(ctx, reset), 400)
			break
		}
		start := make(chan struct{})
		var ready, done sync.WaitGroup
		var pair [2]Outcome
		ready.Add(len(pair))
		for i := range pair {
			done.Go(func() {
				ready.Done()
				<-start
				pair[i] = s.Reset(ctx, reset)
			})
		}
		ready.Wait()
		close(start)
		done.Wait()
		if pair[1].Status == 200 {
			pair[0], pair[1] = pair[1], pair[0]
		}
		if pair[0] != (Outcome{Status: 200, OK: true, SignedOut: true}) || (pair[1].Status != 400 && pair[1].Status != 409) {
			t.Fatal("reset did not have exactly one winner")
		}
		trialStatus(t, pair[1], pair[1].Status)
		trialStatus(t, s.Reset(ctx, reset), 400)
		trialStatus(t, s.Member(ctx, bind), 401)
	case "blocked", "close", "tokenRestore":
		closeReq := signed("closeCode")
		if f.Scenario == "blocked" {
			trialStatus(t, s.Member(ctx, closeReq), 409)
			break
		}
		closeReq.Code = receive(s.Member(ctx, closeReq), "close")
		closeReq.Action, closeReq.Confirm = "close", trialName
		trialStatus(t, s.Member(ctx, closeReq), 400)
		closeReq.Understood = true
		out := s.Member(ctx, closeReq)
		trialStatus(t, out, 200)
		if !out.SignedOut || out.Pending == nil || out.Pending.GraceHours != 24 {
			t.Fatal("cooling period missing")
		}
		proof := out.Pending.CancelToken
		raw, err := base64.RawURLEncoding.Strict().DecodeString(proof)
		hash := sha256.Sum256([]byte(proof))
		var stored bool
		if err != nil || len(raw) != 32 || db.QueryRow(ctx, `SELECT token_hash=$2 AND due=$3 AND due=requested+86400000
			FROM ops.deletion_requests WHERE owner=$1`, f.ID, hash[:], out.Pending.DueAt).Scan(&stored) != nil || !stored {
			t.Fatal("cancellation proof or deadline mismatch")
		}
		silent(s.Reset(ctx, request))
		trialStatus(t, s.Member(ctx, bind), 401)
		cancelReq := Request{Action: "cancelClose", Peer: trialPeer, CancelToken: f.Token}
		trialStatus(t, s.Reset(ctx, cancelReq), 400)
		if f.Scenario == "tokenRestore" {
			cancelReq.CancelToken = proof
			checkTrialRestored(t, s.Reset(ctx, cancelReq))
			trialStatus(t, s.Reset(ctx, cancelReq), 400)
			trialStatus(t, s.Member(ctx, bind), 401)
		}
	case "expiredClose":
		silent(s.Reset(ctx, restore))
		trialStatus(t, s.Reset(ctx, Request{Action: "cancelClose", Peer: trialPeer, CancelToken: f.Token}), 400)
		restore.Action, restore.Code = "cancelClose", "000000"
		trialStatus(t, s.Reset(ctx, restore), 400)
	case "restore":
		wrong := restore
		wrong.Name = "Missing342"
		silent(s.Reset(ctx, wrong))
		now = now.Add(time.Minute)
		restore.Code = receive(s.Reset(ctx, restore), "cancel")
		restore.Action = "cancelClose"
		checkTrialRestored(t, s.Reset(ctx, restore))
		trialStatus(t, s.Reset(ctx, restore), 400)
		trialStatus(t, s.Member(ctx, bind), 401)
	default:
		t.Fatal("unknown fixture scenario")
	}
	if len(mail) != 0 || ctx.Err() != nil {
		t.Fatal("unexpected delivery or timeout")
	}
	fmt.Println("MEMBER_OK")
}

func checkTrialRestored(t *testing.T, out Outcome) {
	t.Helper()
	if out != (Outcome{Status: 200, OK: true, Restored: true, Name: trialName}) {
		t.Fatal("account was not restored")
	}
}

func TestMemberFixtureProtocol(t *testing.T) {
	sample := func() string { return fmt.Sprintf("%x", sha256.Sum256([]byte(rand.Text()))) }
	f := memberFixture{User: "member_" + sample()[:24], Scenario: "bind", ID: "5ae2cc8b-7d27-41bb-904b-80f9fe407693"}
	raw := sha256.Sum256([]byte(rand.Text()))
	f.Token, f.Secret, f.Password, f.Next = base64.RawURLEncoding.EncodeToString(raw[:]), sample(), sample(), sample()
	buf, _ := json.Marshal(f)
	if result, ok := readMemberFixture(bytes.NewReader(buf)); !ok || result != f {
		t.Fatal("valid fixture was rejected")
	}
	for _, bad := range []string{
		string(buf) + "{}", strings.Repeat(" ", 1025), strings.Replace(string(buf), "member_", "outside_", 1),
		strings.Replace(string(buf), "bind", "unknown", 1), strings.Replace(string(buf), "Password", "password", 1),
		strings.Replace(string(buf), "{", `{"User":"other",`, 1), strings.Replace(string(buf), "{", `{"DSN":"other",`, 1),
		strings.Replace(string(buf), f.Token, "bad", 1),
	} {
		if _, ok := readMemberFixture(strings.NewReader(bad)); ok {
			t.Fatal("unexpected fixture was accepted")
		}
	}
}
