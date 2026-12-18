package authsession

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/crypto/scrypt"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
	"golang.org/x/text/unicode/norm"
)

var accountName = regexp.MustCompile(`^[\p{L}\p{N}_.@-]{2,32}$`)

// ECMAScript trim() and \s include the byte order mark and exclude NEXT LINE.
func jsSpace(r rune) bool {
	return r == '\ufeff' || r != '\u0085' && unicode.IsSpace(r)
}

func normalizeName(raw string) (display, login string, ok bool) {
	display = strings.TrimFunc(norm.NFKC.String(raw), jsSpace)
	if !accountName.MatchString(display) {
		return "", "", false
	}
	login = display
	if strings.ContainsRune(display, 'Σ') {
		login = resolveSigma(display)
	}
	return display, cases.Lower(language.Und).String(login), true
}

// For this NFKC name alphabet, only dots and modifier letters can be
// case-ignorable. x/text can treat a leading modifier as a cased letter,
// changing the login. Node's Unicode 17 also classifies U+0295 as uncased.
func resolveSigma(display string) string {
	name := []rune(display)
	cased := func(i, step int) bool {
		for ; i >= 0 && i < len(name); i += step {
			r := name[i]
			if r != '.' && !unicode.Is(unicode.Lm, r) {
				return r != '\u0295' && unicode.In(r, unicode.Lu, unicode.Ll, unicode.Lt)
			}
		}
		return false
	}
	for i, r := range name {
		if r == 'Σ' {
			name[i] = 'σ'
			if cased(i-1, -1) && !cased(i+1, 1) {
				name[i] = 'ς'
			}
		}
	}
	return string(name)
}

func validPassword(raw string) bool {
	n := utf8.RuneCountInString(raw)
	return n >= 8 && n <= 128 && strings.TrimFunc(raw, jsSpace) != ""
}

// Invitation limits use JavaScript String.length. Names and passwords use code points.
func utf16Length(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

func invitationDigest(raw string) (string, bool) {
	if utf16Length(raw) > 64 {
		return "", false
	}
	code := strings.Map(func(r rune) rune {
		if r == '-' || jsSpace(r) {
			return -1
		}
		return r
	}, norm.NFKC.String(raw))
	code = cases.Upper(language.Und).String(code)
	if utf16Length(code) != 20 {
		return "", false
	}
	return sha256Hex(code), true
}

func sessionDigest(raw string) string {
	return sha256Hex(raw)
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func newToken() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b[:]), nil
}

func newID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:]), nil
}

func newSalt() ([]byte, error) {
	b := make([]byte, 16)
	_, err := rand.Read(b)
	return b, err
}

var (
	errDeriveBusy    = errors.New("scrypt queue full or expired")
	errDeriveTimeout = errors.New("scrypt timed out")
	scryptGate       = newDeriveGate()
)

type deriveGate struct {
	active, waiting chan struct{}
}

func newDeriveGate() *deriveGate {
	return &deriveGate{active: make(chan struct{}, 2), waiting: make(chan struct{}, 8)}
}

func (g *deriveGate) acquire(ctx context.Context) error {
	select {
	case g.active <- struct{}{}:
		return nil
	default:
	}
	select {
	case g.waiting <- struct{}{}:
		defer func() { <-g.waiting }()
	default:
		return errDeriveBusy
	}
	select {
	case g.active <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(1500 * time.Millisecond):
		return errDeriveBusy
	}
}

func (g *deriveGate) run(ctx context.Context, task func() ([]byte, error)) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := g.acquire(ctx); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		<-g.active
		return nil, err
	}
	type result struct {
		key []byte
		err error
	}
	done := make(chan result, 1)
	go func() {
		// scrypt cannot be interrupted. Keep its slot until the work actually
		// finishes, even if the caller has already timed out or disconnected.
		key, err := task()
		<-g.active
		done <- result{key, err}
	}()
	select {
	case r := <-done:
		return r.key, r.err
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(12 * time.Second):
		return nil, errDeriveTimeout
	}
}

func derive(ctx context.Context, password string, salt []byte) ([]byte, error) {
	// A canceled caller may reuse its salt buffer while scrypt is still running.
	salt = slices.Clone(salt)
	return scryptGate.run(ctx, func() ([]byte, error) {
		return scrypt.Key([]byte(password), salt, 65536, 8, 2, 64)
	})
}

// NormalizeName shares account lookup rules with authenticated account changes.
func NormalizeName(raw string) (display, login string, ok bool) { return normalizeName(raw) }

// ValidPassword checks the site's password format before key derivation.
func ValidPassword(raw string) bool { return validPassword(raw) }

// Derive uses the same bounded scrypt queue as sign-in. Reject malformed inputs
// without consuming a worker. Callers should clear returned keys after use.
func Derive(ctx context.Context, password string, salt []byte) ([]byte, error) {
	if len(salt) != 16 || !validPassword(password) {
		return nil, errors.New("invalid credential input")
	}
	return derive(ctx, password, salt)
}
