package authsession

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Backend owns account and session checks, including logout's account binding.
// Only public state and client-safe error messages may be returned.
type Backend interface {
	Register(context.Context, Request) Outcome
	Login(context.Context, Request) Outcome
	Me(context.Context, Request) Outcome
	Logout(context.Context, Request) Outcome
}

type sessionHandler struct {
	store                    Backend
	origin, host, cookieName string
	secure                   bool
	guard                    attemptGuard
}

var (
	hostLabel    = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
	numericLabel = regexp.MustCompile(`^(?:[0-9]+|0x[0-9a-f]*)$`)
)

func validOrigin(origin string, u *url.URL) bool {
	if origin != u.Scheme+"://"+u.Host || u.Host == "" || strings.HasSuffix(u.Host, ":") {
		return false
	}
	if s := u.Port(); s != "" {
		port, err := strconv.ParseUint(s, 10, 16)
		if err != nil || s[0] == '0' || u.Scheme == "http" && port == 80 || u.Scheme == "https" && port == 443 {
			return false
		}
	}
	name := u.Hostname()
	ip, err := netip.ParseAddr(name)
	if err == nil {
		if ip.Zone() != "" || ip.String() != name || ip.IsUnspecified() || ip.Is6() != strings.HasPrefix(u.Host, "[") {
			return false
		}
	} else {
		// Browsers interpret names ending in a number as IPv4. Accept only
		// canonical address literals parsed above, never alternate spellings.
		last := name[strings.LastIndexByte(name, '.')+1:]
		if len(name) > 253 || strings.HasPrefix(u.Host, "[") || numericLabel.MatchString(last) {
			return false
		}
		for label := range strings.SplitSeq(name, ".") {
			if !hostLabel.MatchString(label) {
				return false
			}
		}
	}
	return u.Scheme == "https" || u.Scheme == "http" && (name == "localhost" || ip.IsLoopback())
}

// NewHandler does not listen or mount routes. Use one instance for the entire
// exercise so all credential attempts share the same bounded counters.
func NewHandler(store Backend, origin, cookieName string) (http.Handler, error) {
	u, err := url.Parse(origin)
	if store == nil || err != nil || !validOrigin(origin, u) {
		return nil, errors.New("invalid session backend or origin")
	}
	secure := u.Scheme == "https"
	lower := strings.ToLower(cookieName)
	if (&http.Cookie{Name: cookieName}).Valid() != nil || strings.HasPrefix(lower, "__host-") ||
		!secure && (strings.HasPrefix(lower, "__secure-") || strings.HasPrefix(lower, "__http-")) {
		return nil, errors.New("invalid session cookie name")
	}
	h := &sessionHandler{store: store, origin: origin, host: u.Host, cookieName: cookieName, secure: secure}
	h.guard.buckets = make(map[[sha256.Size]byte]*attemptBucket)
	if _, err := rand.Read(h.guard.salt[:]); err != nil {
		return nil, err
	}
	return h, nil
}

func (h *sessionHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	path := r.URL.EscapedPath()
	out := h.handle(w, r, path)
	if out.Status == http.StatusOK {
		if h.success(w, path, out) {
			return
		}
		out = Outcome{}
	}
	if out.Status < 400 || out.Status > 599 || out.Message == "" {
		out = Outcome{Status: 503, Message: "服务暂时不可用，请稍后重试"}
	}
	if out.Status == 503 || out.Status == 504 {
		w.Header().Set("Retry-After", "1")
	}
	w.WriteHeader(out.Status)
	if r.Method != http.MethodHead {
		body, _ := json.Marshal(map[string]string{"error": out.Message})
		_, _ = w.Write(body)
	}
}

func (h *sessionHandler) handle(w http.ResponseWriter, r *http.Request, path string) Outcome {
	if r.Host != h.host || r.URL.IsAbs() && r.URL.Scheme+"://"+r.URL.Host != h.origin {
		return Outcome{Status: 403, Message: "请使用本站地址访问"}
	}
	method := http.MethodPost
	switch path {
	case "/api/me":
		method = http.MethodGet
	case "/api/register", "/api/login", "/api/logout":
	default:
		return Outcome{Status: 404, Message: "未找到页面"}
	}
	if r.Method != method {
		return Outcome{Status: 405, Message: "不支持此请求方式"}
	}
	origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
	if len(r.Header.Values("Origin")) > 1 || len(r.Header.Values("Sec-Fetch-Site")) > 1 ||
		origin != "" && origin != h.origin || site != "" && site != "same-origin" && site != "none" {
		return Outcome{Status: 403, Message: "请从本站访问工作台"}
	}
	var req Request
	cookies := r.CookiesNamed(h.cookieName)
	if len(cookies) > 1 {
		return Outcome{Status: 400, Message: "会话信息有误"}
	}
	if len(cookies) == 1 {
		req.Token = cookies[0].Value
	}
	switch path {
	case "/api/me":
		return h.store.Me(r.Context(), req)
	case "/api/logout":
		req.Expected = strings.Join(r.Header.Values("X-Swan-Account"), ", ")
		return h.store.Logout(r.Context(), req)
	}
	if failure := readCredentials(w, r, &req); failure.Status != 0 {
		return failure
	}
	signup := path == "/api/register"
	var clear func()
	if _, login, ok := normalizeName(req.Name); ok && validPassword(req.Password) {
		var message string
		clear, message = h.guard.login(r.RemoteAddr, login, signup)
		if message != "" {
			return Outcome{Status: 429, Message: message}
		}
	}
	if signup {
		return h.store.Register(r.Context(), req)
	}
	out := h.store.Login(r.Context(), req)
	if out.Status == http.StatusOK && clear != nil {
		clear()
	}
	return out
}

func readCredentials(w http.ResponseWriter, r *http.Request, req *Request) Outcome {
	media, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
	if len(r.Header.Values("Content-Type")) != 1 || !strings.EqualFold(strings.TrimSpace(media), "application/json") {
		return Outcome{Status: 415, Message: "请按 JSON 格式提交"}
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16384))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return Outcome{Status: 413, Message: "提交的内容过长"}
	}
	var value any
	if err != nil || json.Unmarshal(data, &value) != nil {
		return Outcome{Status: 400, Message: "无法读取 JSON 数据"}
	}
	fields, ok := value.(map[string]any)
	if !ok {
		return Outcome{Status: 400, Message: "提交的内容应为对象"}
	}
	// Keep JSON keys case-sensitive. Identity and session binding come only
	// from the cookie and logout header, never from a caller's JSON fields.
	req.Name, _ = fields["name"].(string)
	req.Password, _ = fields["password"].(string)
	req.Consent, _ = fields["consent"].(string)
	req.Invitation, _ = fields["invitation"].(string)
	return Outcome{}
}

// Encode the complete public projection before committing a replacement cookie.
func (h *sessionHandler) success(w http.ResponseWriter, path string, out Outcome) bool {
	cookie := &http.Cookie{Name: h.cookieName, Path: "/api", Secure: h.secure,
		HttpOnly: true, SameSite: http.SameSiteStrictMode}
	switch path {
	case "/api/register", "/api/login":
		raw, err := base64.RawURLEncoding.Strict().DecodeString(out.Token)
		if err != nil || len(raw) != 32 || len(out.Token) != 43 || out.User == nil {
			return false
		}
		cookie.Value, cookie.MaxAge = out.Token, int(sessionAge/time.Second)
	case "/api/logout":
		if out.User != nil {
			return false
		}
		cookie.MaxAge = -1
	}
	if user := out.User; user != nil {
		if user.ID == "" || user.Name == "" || user.Staff || len(user.Roles) != 0 || len(user.Permissions) != 0 {
			return false
		}
		out.User = &User{ID: user.ID, Name: user.Name, Roles: []string{}, Permissions: []string{}}
		if state := bytes.TrimSpace(out.State); len(state) == 0 || state[0] != '{' {
			return false
		}
	} else {
		out.State = nil
	}
	body, err := json.Marshal(struct {
		User  *User           `json:"user"`
		State json.RawMessage `json:"state,omitempty"`
	}{out.User, out.State})
	if err != nil {
		return false
	}
	if path != "/api/me" {
		http.SetCookie(w, cookie)
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
	return true
}

// As in request-guard.mjs, keep only per-handler HMACs of peer/name keys.
type attemptGuard struct {
	mu      sync.Mutex
	salt    [32]byte
	buckets map[[sha256.Size]byte]*attemptBucket
	cleanAt time.Time
}

type attemptBucket struct {
	left  int
	until time.Time
}

func (g *attemptGuard) login(remote, name string, signup bool) (func(), string) {
	// A direct handler never trusts client-supplied forwarding headers.
	peer := "unknown"
	if addr, err := netip.ParseAddrPort(remote); err == nil {
		peer = addr.Addr().Unmap().String()
	} else if addr, err := netip.ParseAddr(remote); err == nil {
		peer = addr.Unmap().String()
	}
	now := time.Now()
	if _, message := g.spend("all|"+peer, 60, time.Minute, now); message != "" {
		return nil, message
	}
	if signup {
		_, message := g.spend("register|"+peer, 25, 10*time.Minute, now)
		return nil, message
	}
	return g.spend("login|"+peer+"|"+name, 8, 10*time.Minute, now)
}

func (g *attemptGuard) spend(key string, count int, window time.Duration, now time.Time) (func(), string) {
	mac := hmac.New(sha256.New, g.salt[:])
	_, _ = io.WriteString(mac, key)
	id := [sha256.Size]byte(mac.Sum(nil))
	g.mu.Lock()
	defer g.mu.Unlock()
	if !now.Before(g.cleanAt) {
		for k, b := range g.buckets {
			if !now.Before(b.until) {
				delete(g.buckets, k)
			}
		}
		g.cleanAt = now.Add(30 * time.Second)
	}
	item := g.buckets[id]
	if item == nil || !now.Before(item.until) {
		if len(g.buckets) >= 50000 {
			return nil, "请求繁忙，请稍后再试。"
		}
		item = &attemptBucket{left: count, until: now.Add(window)}
		g.buckets[id] = item
	}
	if item.left == 0 {
		return nil, "操作过于频繁，请稍后再试。"
	}
	item.left--
	return func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		// An earlier successful login must not clear a newer window.
		if g.buckets[id] == item {
			delete(g.buckets, id)
		}
	}, ""
}
