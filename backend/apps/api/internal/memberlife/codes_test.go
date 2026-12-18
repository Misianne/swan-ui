package memberlife

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func proofStore(t *testing.T) (*Store, *time.Time) {
	t.Helper()
	// No network or database is opened by these guard-only tests.
	s, err := NewStore(&pgxpool.Pool{}, func(Delivery) {})
	if err != nil {
		t.Fatal("guard initialization failed")
	}
	now := time.Unix(100, 0)
	s.now = func() time.Time { return now }
	return s, &now
}

func syntheticAccount() account {
	a := account{id: rand.Text(), login: "member", name: "Member", address: "member@example.test",
		verified: 1, salt: make([]byte, 16), hash: make([]byte, 64), person: true, personVersion: "1", emailVersion: "2"}
	rand.Read(a.salt)
	rand.Read(a.hash)
	return a
}

func issueTo(t *testing.T, s *Store, a account, action, subject string) Delivery {
	t.Helper()
	d, denied := s.prepare(action, a.address, subject, "127.0.0.1")
	if denied.Status != 0 || !regexp.MustCompile(`^[0-9]{6}$`).MatchString(d.Code) {
		t.Fatal("could not create private six-digit challenge")
	}
	if s.publish(d, subject, a) != issued() {
		t.Fatal("could not store challenge")
	}
	return d
}

func TestMailInput(t *testing.T) {
	for raw, want := range map[string]string{
		"\ufeff A+B@EXAMPLE.TEST\t": "a+b@example.test",
		"one|two@example.test":      "one|two@example.test",
		".a@example.test":           "", "a.@example.test": "", "a..b@example.test": "",
		"a@example": "", "a@b.c": "", "a@b..test": "", "a@b.c0": "",
		"\ra@example.test": "", "\u0085a@example.test": "", "a\x00@example.test": "",
		"İ@example.test": "", "mail <a@example.test>": "",
		strings.Repeat("a", 65) + "@example.test":   "",
		strings.Repeat(" ", 254) + "a@example.test": "",
	} {
		if addressOf(raw) != want {
			t.Errorf("unexpected email decision for %q", raw)
		}
	}
	if loginOf(" ＭＥＭＢＥＲ ") != "member" || loginOf("a b") != "" {
		t.Fatal("principal normalization drifted")
	}
	for raw, want := range map[string]string{
		"[::ffff:127.0.0.1]:1000": "127.0.0.1", "127.0.0.1": "127.0.0.1", "127.0.0.1:1001": "127.0.0.1",
		"fe80::1%zone": "fe80::1", "unknown:forwarded": "unknown",
	} {
		if peerOf(raw) != want {
			t.Fatalf("unexpected peer for %q", raw)
		}
	}
}

func TestCodeScopeAndPrivacy(t *testing.T) {
	s, _ := proofStore(t)
	a := syntheticAccount()
	var received []Delivery
	s.delivery = func(d Delivery) { received = append(received, d) }
	d := issueTo(t, s, a, "bind", a.id)
	if len(received) != 1 || received[0] != d {
		t.Fatal("simulated mailbox lost a delivery")
	}
	for _, wrong := range []struct{ action, address, subject string }{
		{"reset", a.address, a.id}, {"close", a.address, a.id}, {"bind", "other@example.test", a.id}, {"bind", a.address, "other"},
	} {
		if _, ok := s.consume(wrong.action, wrong.address, wrong.subject, d.Code, a); ok {
			t.Fatal("wrong scope accepted")
		}
	}
	if _, ok := s.consume("bind", a.address, a.id, d.Code, a); !ok {
		t.Fatal("correct scope rejected")
	}
	if _, ok := s.consume("bind", a.address, a.id, d.Code, a); ok {
		t.Fatal("second use accepted")
	}
	raw, err := json.Marshal(issued())
	if err != nil || string(raw) != `{"ok":true,"expires":600,"resend":60}` {
		t.Fatal("public delivery response leaked details")
	}
	raw, err = json.Marshal(d)
	if err != nil || string(raw) != "{}" {
		t.Fatal("mailbox content was serializable")
	}
	if s.guard.ticket("x", "a|b", "c") == s.guard.ticket("x", "a", "b|c") {
		t.Fatal("ambiguous challenge key")
	}
}

func TestCodeTracksSecurityState(t *testing.T) {
	for _, change := range []func(*account){
		func(a *account) { a.id = rand.Text() }, func(a *account) { a.salt = []byte(rand.Text()) },
		func(a *account) { a.hash = []byte(rand.Text()) }, func(a *account) { a.address = "other@example.test" },
		func(a *account) { a.verified++ }, func(a *account) { a.personVersion = "3" }, func(a *account) { a.emailVersion = "4" },
		func(a *account) { a.deletion = rand.Text() }, func(a *account) { a.tokenHash = []byte(rand.Text()) },
	} {
		s, _ := proofStore(t)
		a := syntheticAccount()
		d := issueTo(t, s, a, "reset", "")
		change(&a)
		if _, ok := s.consume("reset", d.Address, "", d.Code, a); ok {
			t.Fatal("code authorized a changed account")
		}
	}
	s, _ := proofStore(t)
	a, b := syntheticAccount(), syntheticAccount()
	d1 := issueTo(t, s, a, "reset", "")
	d2 := issueTo(t, s, a, "close", a.id)
	d3 := issueTo(t, s, b, "bind", b.id)
	s.invalidate(a.id)
	if len(s.guard.codes) != 1 {
		t.Fatal("incorrect number of remaining challenges")
	}
	if _, ok := s.consume("reset", d1.Address, "", d1.Code, a); ok {
		t.Fatal("reset survived invalidation")
	}
	if _, ok := s.consume("close", d2.Address, a.id, d2.Code, a); ok {
		t.Fatal("close survived invalidation")
	}
	if _, ok := s.consume("bind", d3.Address, b.id, d3.Code, b); !ok {
		t.Fatal("unrelated member lost their challenge")
	}
}

func TestCodeExhaustionAndExpiry(t *testing.T) {
	for _, attempts := range []int{4, 5} {
		s, _ := proofStore(t)
		a := syntheticAccount()
		d := issueTo(t, s, a, "reset", "")
		for range attempts {
			if _, ok := s.consume("reset", d.Address, "", "bad", a); ok {
				t.Fatal("bad code accepted")
			}
		}
		if _, ok := s.consume("reset", d.Address, "", d.Code, a); ok != (attempts == 4) {
			t.Fatal("wrong attempt limit")
		}
	}
	s, now := proofStore(t)
	a := syntheticAccount()
	d := issueTo(t, s, a, "reset", "")
	*now = now.Add(10 * time.Minute)
	if _, ok := s.consume("reset", d.Address, "", d.Code, a); ok || len(s.guard.codes) != 0 {
		t.Fatal("expiry was not exclusive")
	}
}

func TestOnlyOneCodeConsumerWins(t *testing.T) {
	s, _ := proofStore(t)
	a := syntheticAccount()
	d := issueTo(t, s, a, "reset", "")
	var accepted atomic.Int32
	var group sync.WaitGroup
	start := make(chan struct{})
	for range 64 {
		group.Go(func() {
			<-start
			if _, ok := s.consume("reset", d.Address, "", d.Code, a); ok {
				accepted.Add(1)
			}
		})
	}
	close(start)
	group.Wait()
	if accepted.Load() != 1 {
		t.Fatal("code was not consumed exactly once")
	}
}

func TestMailAndPasswordLimits(t *testing.T) {
	s, now := proofStore(t)
	a := syntheticAccount()
	if _, deny := s.prepare("reset", a.address, "", "127.0.0.1"); deny.Status != 0 {
		t.Fatal("initial send denied")
	}
	if _, deny := s.prepare("reset", a.address, "", "127.0.0.2"); deny != limited() {
		t.Fatal("resend cooldown bypassed")
	}
	// The rejected resend is also charged to the address budget.
	for range 6 {
		*now = now.Add(time.Minute)
		if _, deny := s.prepare("reset", a.address, "", "127.0.0.1"); deny.Status != 0 {
			t.Fatal("early address limit")
		}
	}
	if _, deny := s.prepare("cancel", a.address, "", "127.0.0.2"); deny != limited() {
		t.Fatal("address limit bypassed")
	}
	*now = now.Add(time.Hour)
	for i := 0; i < 50; i++ {
		if _, deny := s.prepare("reset", fmt.Sprintf("mail%d@example.test", i), "", "[::ffff:127.0.0.1]:444"); deny.Status != 0 {
			t.Fatal("early peer limit")
		}
	}
	if _, deny := s.prepare("cancel", a.address, "", "127.0.0.1"); deny != limited() {
		t.Fatal("mapped peer bypassed limit")
	}
	clearOld := s.proof("member", a.id)
	if clearOld == nil {
		t.Fatal("initial password proof denied")
	}
	for range 7 {
		if s.proof("member", a.id) == nil {
			t.Fatal("early password limit")
		}
	}
	clearOld()
	if s.proof("member", a.id) != nil {
		t.Fatal("an older success cleared newer failures")
	}
	*now = now.Add(10 * time.Minute)
	if s.proof("member", a.id) == nil {
		t.Fatal("password proof did not expire")
	}
}

func TestCancelProofAndInvalidInputs(t *testing.T) {
	var nonce [32]byte
	rand.Read(nonce[:])
	raw := base64.RawURLEncoding.EncodeToString(nonce[:])
	want := sha256.Sum256([]byte(raw))
	if !bytes.Equal(cancelDigest(raw), want[:]) {
		t.Fatal("token digest differs from original account format")
	}
	for _, bad := range []string{"", raw + "=", raw[1:], raw[:42] + "!", "\n" + raw} {
		if cancelDigest(bad) != nil {
			t.Fatal("accepted malformed token")
		}
	}
	s, _ := proofStore(t)
	for _, r := range []Request{
		{Action: "unknown"}, {Action: "request", Address: "invalid"}, {Action: "reset", Address: "invalid"},
		{Action: "cancelClose", CancelToken: "short", Address: "a@example.test", Name: "member"},
		{Action: "cancelClose", Name: "member"},
	} {
		if s.Reset(t.Context(), r).Status != 400 {
			t.Fatal("invalid reset accepted")
		}
	}
	if s.Member(t.Context(), Request{Action: "password"}).Status != 401 {
		t.Fatal("unauthenticated change accepted")
	}
	a := syntheticAccount()
	if s.close(t.Context(), lookup{}, a, Request{Confirm: a.name, Understood: true}) != invalidCode() {
		t.Fatal("bound email confirmation bypassed")
	}
	if s.close(t.Context(), lookup{}, a, Request{Confirm: a.name}).Status != 400 {
		t.Fatal("confirmation bypassed")
	}
	if store, err := NewStore(nil, func(Delivery) {}); err == nil || store != nil {
		t.Fatal("nil database accepted")
	}
	if store, err := NewStore(&pgxpool.Pool{}, nil); err == nil || store != nil {
		t.Fatal("nil mailbox accepted")
	}
}
