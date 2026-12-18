package authsession

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestCredentialNames(t *testing.T) {
	for _, tc := range []struct{ raw, display, login string }{
		{"\ufeff　ＡＢ１２＠_-.\t", "AB12@_-.", "ab12@_-."},
		{"Cafe\u0301天鹅", "Café天鹅", "café天鹅"},
		{"İÇ", "İÇ", "i\u0307ç"},
		{"ΟΣ", "ΟΣ", "ος"},
		{"A.Σ", "A.Σ", "a.ς"},
		{"AΣ.B", "AΣ.B", "aσ.b"},
		{"ʕΣ", "ʕΣ", "ʕσ"},
		{"XΣʕ", "XΣʕ", "xςʕ"},
		{"ˀΣ", "ˀΣ", "ˀσ"},
		{"XˀΣ", "XˀΣ", "xˀς"},
		{"ẞB", "ẞB", "ßb"},
		{"Ⅷ", "VIII", "viii"},
		{strings.Repeat("𠀀", 32), strings.Repeat("𠀀", 32), strings.Repeat("𠀀", 32)},
	} {
		display, login, ok := normalizeName(tc.raw)
		if !ok || display != tc.display || login != tc.login {
			t.Errorf("normalizeName(%q) = %q, %q, %v", tc.raw, display, login, ok)
		}
	}
	for _, raw := range []string{"", "天", "a b", "a/b", "a🙂", "\u0085AB", "A\u200bB", strings.Repeat("名", 33), strings.Repeat("Ⅷ", 9)} {
		if _, _, ok := normalizeName(raw); ok {
			t.Errorf("accepted invalid name %q", raw)
		}
	}
}

// Node 24 (Unicode 17) knows these characters. A Go build with older
// tables must reject unsupported names instead of guessing a login key.
func TestCredentialUnicodeBoundary(t *testing.T) {
	for _, tc := range []struct{ raw, display, login string }{
		{"\u1c89X", "\u1c89X", "\u1c8ax"},
		{"\U0001ccd6X", "AX", "ax"},
		{"\U000323b0X", "\U000323b0X", "\U000323b0x"},
	} {
		display, login, ok := normalizeName(tc.raw)
		if ok && (display != tc.display || login != tc.login) || !ok && (display != "" || login != "") {
			t.Errorf("unexpected name mapping for %q", tc.raw)
		}
	}
}

func TestCredentialPasswords(t *testing.T) {
	for _, raw := range []string{"       a", strings.Repeat("😀", 8), strings.Repeat("密", 128), strings.Repeat("\u0085", 8)} {
		if !validPassword(raw) {
			t.Errorf("rejected valid password of %d bytes", len(raw))
		}
	}
	for _, raw := range []string{"", "1234567", strings.Repeat("😀", 7), strings.Repeat("密", 129), " \t\r\n\u00a0\u3000\ufeff "} {
		if validPassword(raw) {
			t.Errorf("accepted invalid password of %d bytes", len(raw))
		}
	}
}

// Fixed vectors from node:crypto with synthetic inputs.
func TestCredentialDigests(t *testing.T) {
	for raw, want := range map[string]string{
		"":            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
		"Aa-Bb_cc== ": "4fadb1bc57f4e01095a24448e1f3ea6fe7c2c5c4eec3f7eea57f5e1e8491e261",
	} {
		if got := sessionDigest(raw); got != want {
			t.Errorf("sessionDigest(%q) = %s", raw, got)
		}
	}
	for raw, want := range map[string]string{
		"ａｂｃｄｅ－fghjk\tLmnpq-\ufeffrstuv":                        "da4e7ea9782c8cb109255854f713c0f231925c812491d35bc39200cfa5c39d0d",
		strings.Repeat("a", 18) + "ß":                           "9e22c19140f7b138f6edbe64cf6d0e270dbe0957ba259d1bda0210ba33a31329",
		strings.Repeat(" ", 44) + strings.Repeat("a", 18) + "😀": "892a251dcef46534e2e0207876a06f00afcc508d4a44ba4c62166d0e33cd3002",
	} {
		if got, ok := invitationDigest(raw); !ok || got != want {
			t.Errorf("invitationDigest(%q) = %q, %v", raw, got, ok)
		}
	}
	for _, raw := range []string{"", strings.Repeat("A", 19), strings.Repeat("A", 21), strings.Repeat(" ", 45) + strings.Repeat("a", 18) + "😀"} {
		if _, ok := invitationDigest(raw); ok {
			t.Errorf("accepted invalid invitation %q", raw)
		}
	}
}

func TestCredentialRandomValues(t *testing.T) {
	uuid := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	var prevID, prevToken string
	var prevSalt []byte
	for range 2 {
		id, err := newID()
		if err != nil || !uuid.MatchString(id) || id == prevID {
			t.Fatal("expected a fresh UUID v4")
		}
		token, err := newToken()
		raw, decodeErr := base64.RawURLEncoding.Strict().DecodeString(token)
		if err != nil || decodeErr != nil || len(raw) != 32 || token == prevToken {
			t.Fatal("expected a fresh 32-byte base64url token")
		}
		salt, err := newSalt()
		if err != nil || len(salt) != 16 || bytes.Equal(salt, prevSalt) {
			t.Fatal("expected a fresh 16-byte salt")
		}
		prevID, prevToken, prevSalt = id, token, salt
	}
}

func TestDeriveNodeVector(t *testing.T) {
	salt := []byte{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}
	const want = "0ea1e87e8c6e1200074d2c7fe80af3d1fdcb05aec9ed669e1e19028bdd47471a6c1a2914650e7b837a3072a0a524b9120aff385e9e82fae183659e9f7f769a0d"
	key, err := derive(t.Context(), "  密码😀abc  ", salt)
	if err != nil || hex.EncodeToString(key) != want {
		t.Fatalf("scrypt output differs from Node vector (err %v)", err)
	}
}

func TestDeriveGate(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		g := newDeriveGate()
		release := make(chan struct{}, 2)
		defer close(release)
		blocked := func() ([]byte, error) {
			<-release
			return nil, nil
		}
		results := make(chan error, 10)
		call := func(ctx context.Context) {
			_, err := g.run(ctx, blocked)
			results <- err
		}
		active, cancelActive := context.WithCancel(t.Context())
		go call(active)
		go call(t.Context())
		synctest.Wait()
		waiter, cancelWaiter := context.WithCancel(t.Context())
		go call(waiter)
		for range 7 {
			go call(t.Context())
		}
		synctest.Wait()
		if len(g.active) != 2 || len(g.waiting) != 8 {
			t.Fatal("incorrect scrypt concurrency or queue capacity")
		}
		if _, err := g.run(t.Context(), blocked); !errors.Is(err, errDeriveBusy) || time.Since(start) != 0 {
			t.Fatal("overflow must fail immediately")
		}
		cancelWaiter()
		if !errors.Is(<-results, context.Canceled) || len(g.waiting) != 7 {
			t.Fatal("canceled request did not leave the queue")
		}
		cancelActive()
		if !errors.Is(<-results, context.Canceled) || len(g.waiting) != 7 {
			t.Fatal("canceling a running task freed its slot too early")
		}
		for range 7 {
			if !errors.Is(<-results, errDeriveBusy) || time.Since(start) != 1500*time.Millisecond {
				t.Fatal("wrong queue timeout")
			}
		}
		if !errors.Is(<-results, errDeriveTimeout) || time.Since(start) != 12*time.Second || len(g.active) != 2 {
			t.Fatal("wrong task timeout or premature slot release")
		}
		release <- struct{}{}
		release <- struct{}{}
		synctest.Wait()
		if len(g.active) != 0 || len(g.waiting) != 0 {
			t.Fatal("scrypt gate leaked capacity")
		}
	})
}
