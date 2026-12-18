package memberlife

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"io"
	"math/big"
	"net/netip"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

const (
	codeLifetime = 10 * time.Minute
	maxCodes     = 5000
	maxLimits    = 10000
)

var mailbox = regexp.MustCompile(`^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$`)

func addressOf(value string) string {
	// community-store.text validates controls and the raw UTF-16 length
	// before trimming. Preserve that order so padding cannot hide a control.
	if len(value) > 3*254 || !utf8.ValidString(value) {
		return ""
	}
	n := 0
	for _, r := range value {
		n += utf16.RuneLen(r)
		if n > 254 || r < 0x20 && r != '\t' && r != '\n' || r == 0x7f {
			return ""
		}
	}
	address := cases.Lower(language.Und).String(strings.TrimFunc(value, func(r rune) bool {
		return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
	}))
	if !mailbox.MatchString(address) || strings.Contains(address, "..") ||
		strings.HasPrefix(address, ".") || strings.Contains(address, ".@") {
		return ""
	}
	return address
}

func peerOf(remote string) string {
	addr, err := netip.ParseAddr(remote)
	if err != nil {
		ap, err := netip.ParseAddrPort(remote)
		if err != nil {
			return "unknown"
		}
		addr = ap.Addr()
	}
	return addr.WithZone("").Unmap().String()
}

type signature [sha256.Size]byte
type challenge struct {
	digest, binding, owner signature
	until                  time.Time
	left                   int
}
type bucket struct {
	used  int
	until time.Time
}
type codeGuard struct {
	secret  [32]byte
	mu      sync.Mutex
	codes   map[signature]challenge
	limits  map[signature]*bucket
	cleanAt time.Time
}

// Length prefixes keep the domain, action, address and principal distinct even
// when a valid address itself contains punctuation used in other fields.
func (g *codeGuard) mac(fields ...string) signature {
	h := hmac.New(sha256.New, g.secret[:])
	for _, field := range fields {
		var size [8]byte
		binary.BigEndian.PutUint64(size[:], uint64(len(field)))
		_, _ = h.Write(size[:])
		_, _ = io.WriteString(h, field)
	}
	return signature(h.Sum(nil))
}

func (g *codeGuard) clean(now time.Time) {
	if now.Before(g.cleanAt) {
		return
	}
	for key, item := range g.codes {
		if !now.Before(item.until) {
			delete(g.codes, key)
		}
	}
	for key, item := range g.limits {
		if !now.Before(item.until) {
			delete(g.limits, key)
		}
	}
	g.cleanAt = now.Add(30 * time.Second)
}

func (g *codeGuard) spend(now time.Time, key signature, limit int, window time.Duration) *bucket {
	item := g.limits[key]
	if item == nil || !now.Before(item.until) {
		if item == nil && len(g.limits) >= maxLimits {
			return nil
		}
		item = &bucket{until: now.Add(window)}
		g.limits[key] = item
	}
	if item.used >= limit {
		return nil
	}
	item.used++
	return item
}

// Charge before doing password work. A late success cannot clear newer failures.
func (s *Store) proof(kind, principal string) func() {
	g, now := &s.guard, s.now()
	key := g.mac("proof", kind, principal)
	g.mu.Lock()
	defer g.mu.Unlock()
	g.clean(now)
	item := g.spend(now, key, 8, codeLifetime)
	if item == nil {
		return nil
	}
	used := item.used
	return func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		if g.limits[key] == item && item.used == used {
			delete(g.limits, key)
		}
	}
}

func (g *codeGuard) ticket(action, address, subject string) signature {
	return g.mac("ticket", action, address, subject)
}

// Public reset and cancellation limits are independent of whether a subject
// exists. A fresh code replaces the previous code only after successful issue.
func (s *Store) prepare(action, address, subject, peer string) (Delivery, Outcome) {
	g, now := &s.guard, s.now()
	g.mu.Lock()
	g.clean(now)
	allowed := len(g.codes) < maxCodes &&
		g.spend(now, g.mac("peer", peerOf(peer)), 50, codeLifetime) != nil &&
		g.spend(now, g.mac("address", address), 8, time.Hour) != nil &&
		g.spend(now, g.mac("resend", action, address, subject), 1, time.Minute) != nil
	if allowed && (action == "bind" || action == "close") {
		allowed = g.spend(now, g.mac("member", subject), 8, codeLifetime) != nil
	}
	g.mu.Unlock()
	if !allowed {
		return Delivery{}, limited()
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return Delivery{}, busy()
	}
	return Delivery{Action: action, Address: address, Code: fmt.Sprintf("%06d", n)}, Outcome{}
}

func (s *Store) publish(d Delivery, subject string, a account) Outcome {
	g := &s.guard
	id := g.ticket(d.Action, d.Address, subject)
	item := challenge{digest: g.mac("code", string(id[:]), d.Code), binding: g.binding(a),
		owner: g.mac("owner", a.id), until: s.now().Add(codeLifetime), left: 5}
	g.mu.Lock()
	if len(g.codes) >= maxCodes {
		g.mu.Unlock()
		return limited()
	}
	g.codes[id] = item
	g.mu.Unlock()
	s.delivery(d)
	return issued()
}

// Consume atomically before scrypt or any retryable write. Even a rollback
// cannot make a used secret valid again. Recheck the deadline after the work.
func (s *Store) consume(action, address, subject, code string, a account) (time.Time, bool) {
	g := &s.guard
	id := g.ticket(action, address, subject)
	if len(code) != 6 {
		code = ""
	}
	digest := g.mac("code", string(id[:]), code)
	binding := g.binding(a)
	g.mu.Lock()
	defer g.mu.Unlock()
	item, ok := g.codes[id]
	if !ok {
		return time.Time{}, false
	}
	valid := s.now().Before(item.until) && hmac.Equal(item.digest[:], digest[:]) && hmac.Equal(item.binding[:], binding[:])
	item.left--
	if valid || item.left <= 0 || !s.now().Before(item.until) {
		delete(g.codes, id)
	} else {
		g.codes[id] = item
	}
	return item.until, valid
}

func (s *Store) invalidate(owner string) {
	g := &s.guard
	mark := g.mac("owner", owner)
	g.mu.Lock()
	defer g.mu.Unlock()
	for id, c := range g.codes {
		if c.owner == mark {
			delete(g.codes, id)
		}
	}
}
