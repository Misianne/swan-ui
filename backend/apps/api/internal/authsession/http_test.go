package authsession

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

type fakeSessionBackend func(string, Request) Outcome

func (f fakeSessionBackend) Register(_ context.Context, r Request) Outcome { return f("register", r) }
func (f fakeSessionBackend) Login(_ context.Context, r Request) Outcome    { return f("login", r) }
func (f fakeSessionBackend) Me(_ context.Context, r Request) Outcome       { return f("me", r) }
func (f fakeSessionBackend) Logout(_ context.Context, r Request) Outcome   { return f("logout", r) }

const (
	httpOrigin = "http://127.0.0.1:4186"
	httpCookie = "exercise_session"
)

var samplePass = rand.Text()
var httpLogin = loginJSON()

func loginJSON() string {
	body, err := json.Marshal(struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}{"Member", samplePass})
	if err != nil {
		panic(err)
	}
	return string(body)
}

func syntheticSession() Outcome {
	key, err := newToken()
	if err != nil {
		panic(err)
	}
	return Outcome{
		Status: 200, User: &User{ID: "member-id", Name: "Member"},
		State: json.RawMessage(`{"saved":[],"recent":[]}`),
		Token: key,
	}
}

func testSessionHandler(t *testing.T, origin string, store fakeSessionBackend) http.Handler {
	t.Helper()
	h, err := NewHandler(store, origin, httpCookie)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func serveSession(t *testing.T, h http.Handler, r *http.Request, status int) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status || w.Header().Get("Cache-Control") != "no-store" ||
		w.Header().Get("Content-Type") != "application/json; charset=utf-8" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("%s %s got %d, want %d and private JSON", r.Method, r.URL.Path, w.Code, status)
	}
	if status >= 400 {
		var body map[string]string
		if len(w.Header().Values("Set-Cookie")) != 0 || r.Method == "HEAD" && w.Body.Len() != 0 ||
			r.Method != "HEAD" && (json.Unmarshal(w.Body.Bytes(), &body) != nil || len(body) != 1 || body["error"] == "") {
			t.Fatal("unexpected cookie or error envelope")
		}
	}
	return w
}

func TestSessionHTTPConfiguration(t *testing.T) {
	store := fakeSessionBackend(func(string, Request) Outcome { return Outcome{} })
	if _, err := NewHandler(nil, httpOrigin, httpCookie); err == nil {
		t.Error("accepted missing backend")
	}
	for _, origin := range []string{
		"", "localhost", "http://example.test", "http://0.0.0.0:4186", "http://localhost.test", "http://[::]",
		"ftp://localhost", "https://", "https://member@example.test", "https://example.test/api", "https://example.test?",
		"https://example.test#anchor", "https://bad..test", "https://example.test:", "https://example.test:65536",
		"https://example.test:443", "https://example.test:0123", "https://example.test:0",
		"https://127.1", "https://999.0.0.1", "https://0x7f000001", "https://[127.0.0.1]",
	} {
		if _, err := NewHandler(store, origin, httpCookie); err == nil {
			t.Errorf("accepted invalid origin %q", origin)
		}
	}
	for _, cookie := range []string{"", "a b", "a=b", "name;path=/", "__Host-member", "__Secure-member"} {
		if _, err := NewHandler(store, httpOrigin, cookie); err == nil {
			t.Errorf("accepted invalid cookie name %q", cookie)
		}
	}
	for _, origin := range []string{httpOrigin, "http://localhost", "http://[::1]:4186", "https://example.test:8443"} {
		testSessionHandler(t, origin, store)
	}
}

func TestSessionHTTPCookieLifecycle(t *testing.T) {
	for _, origin := range []string{httpOrigin, "https://example.test"} {
		t.Run(origin, func(t *testing.T) {
			session := syntheticSession()
			var operation string
			var expected Request
			h := testSessionHandler(t, origin, func(method string, in Request) Outcome {
				if operation != method || in != expected {
					t.Fatal("incorrect operation, credentials or session binding")
				}
				switch method {
				case "me":
					if in.Token == "" {
						return Outcome{Status: 200}
					}
				case "logout":
					if in.Token != "" && in.Expected != session.User.ID {
						return Outcome{Status: 409, Message: "当前账号已改变，请刷新页面"}
					}
					return Outcome{Status: 200}
				}
				return session
			})
			checkCookie := func(w *httptest.ResponseRecorder, value string, maxAge int) {
				t.Helper()
				c := w.Result().Cookies()
				if len(c) != 1 || c[0].Name != httpCookie || c[0].Value != value || c[0].Path != "/api" ||
					c[0].Domain != "" || !c[0].HttpOnly || c[0].SameSite != http.SameSiteStrictMode ||
					c[0].Secure != strings.HasPrefix(origin, "https:") || c[0].MaxAge != maxAge {
					t.Fatal("incorrect session cookie")
				}
			}
			const profile = `{"user":{"id":"member-id","name":"Member","roles":[],"permissions":[],"staff":false},"state":{"saved":[],"recent":[]}}`
			for _, operation = range []string{"register", "login"} {
				data := strings.TrimSuffix(httpLogin, "}") +
					`,"Name":"ignored","consent":"policy","invitation":"sample",` +
					`"token":"` + rand.Text() + `","expected":"ignored","roles":["owner"],"staff":true}`
				r := httptest.NewRequest("POST", origin+"/api/"+operation, strings.NewReader(data))
				r.Header.Set("Origin", origin)
				r.Header.Set("Sec-Fetch-Site", "same-origin")
				r.Header.Set("Content-Type", "Application/JSON; charset=utf-8")
				prior := rand.Text()
				r.Header.Set("Cookie", "other=ignored; "+httpCookie+"="+prior)
				r.Header.Set("X-Swan-Account", "ignored")
				expected = Request{Consent: "policy", Invitation: "sample", Token: prior}
				expected.Password, expected.Name = samplePass, "Member"
				w := serveSession(t, h, r, 200)
				if w.Body.String() != profile {
					t.Fatal("unexpected public account fields")
				}
				checkCookie(w, session.Token, 1209600)
			}
			operation = "me"
			for _, token := range []string{session.Token, ""} {
				r := httptest.NewRequest("GET", origin+"/api/me?role=owner", nil)
				r.Header.Set("Sec-Fetch-Site", "none")
				want := `{"user":null}`
				if token != "" {
					r.AddCookie(&http.Cookie{Name: httpCookie, Value: token})
					want = profile
				}
				expected = Request{Token: token}
				w := serveSession(t, h, r, 200)
				if w.Body.String() != want || w.Header().Get("Set-Cookie") != "" {
					t.Fatal("unexpected me response or cookie rotation")
				}
			}
			operation = "logout"
			expected = Request{}
			anon := httptest.NewRequest("POST", origin+"/api/logout", strings.NewReader("body is ignored"))
			checkCookie(serveSession(t, h, anon, 200), "", -1)
			duplicate := httptest.NewRequest("POST", origin+"/api/logout", nil)
			duplicate.AddCookie(&http.Cookie{Name: httpCookie, Value: session.Token})
			duplicate.Header.Add("X-Swan-Account", "member-id")
			duplicate.Header.Add("X-Swan-Account", "other")
			key := session.Token
			expected = Request{Token: key, Expected: "member-id, other"}
			serveSession(t, h, duplicate, 409)
			for _, account := range []string{"", "other", "member-id"} {
				r := httptest.NewRequest("POST", origin+"/api/logout", nil)
				r.AddCookie(&http.Cookie{Name: httpCookie, Value: session.Token})
				if account != "" {
					r.Header.Set("X-Swan-Account", account)
				}
				expected = Request{Token: key, Expected: account}
				if account != "member-id" {
					serveSession(t, h, r, 409)
					continue
				}
				w := serveSession(t, h, r, 200)
				checkCookie(w, "", -1)
				if w.Body.String() != `{"user":null}` {
					t.Fatal("unexpected logout response")
				}
			}
		})
	}
}

func TestSessionHTTPRejectedBeforeStore(t *testing.T) {
	h := testSessionHandler(t, httpOrigin, func(string, Request) Outcome {
		t.Fatal("rejected request reached the backend")
		return Outcome{}
	})
	for _, tt := range []struct {
		method, path, header, value, body string
		code                              int
	}{
		{"GET", "/api/register", "", "", "", 405},
		{"GET", "/api/login", "", "", "", 405},
		{"POST", "/api/me", "", "", "", 405},
		{"HEAD", "/api/me", "", "", "", 405},
		{"GET", "/api/logout", "", "", "", 405},
		{"GET", "/api/admin", "", "", "", 404},
		{"POST", "/api/%6cogin", "", "", httpLogin, 404},
		{"POST", "/api/login", "Host", "other.test", httpLogin, 403},
		{"GET", "/api/me", "Origin", "null", "", 403},
		{"POST", "/api/logout", "Origin", "https://other.test", "", 403},
		{"POST", "/api/register", "Sec-Fetch-Site", "same-site", httpLogin, 403},
		{"POST", "/api/logout", "Sec-Fetch-Site", "cross-site", "", 403},
		{"GET", "/api/me", "Cookie", httpCookie + "=one; " + httpCookie + "=two", "", 400},
		{"POST", "/api/register", "Content-Type", "", httpLogin, 415},
		{"POST", "/api/login", "Content-Type", "text/plain", httpLogin, 415},
		{"POST", "/api/login", "", "", `{}` + strings.Repeat(" ", 16383), 413},
		{"POST", "/api/register", "", "", `{}{}`, 400},
		{"POST", "/api/login", "", "", `null`, 400},
		{"POST", "/api/register", "", "", `[]`, 400},
		{"POST", "/api/login", "", "", "", 400},
	} {
		r := httptest.NewRequest(tt.method, httpOrigin+tt.path, strings.NewReader(tt.body))
		r.Header.Set("Content-Type", "application/json")
		switch tt.header {
		case "Host":
			r.Host = tt.value
		case "":
		default:
			r.Header.Set(tt.header, tt.value)
		}
		serveSession(t, h, r, tt.code)
	}
	for key, value := range map[string]string{"Sec-Fetch-Site": "same-origin", "Origin": httpOrigin} {
		r := httptest.NewRequest("GET", httpOrigin+"/api/me", nil)
		r.Header.Add(key, value)
		r.Header.Add(key, value)
		serveSession(t, h, r, 403)
	}
	r := credentialRequest("register", httpLogin)
	r.Header.Add("Content-Type", "text/plain")
	serveSession(t, h, r, 415)
}

func credentialRequest(route, data string) *http.Request {
	r := httptest.NewRequest("POST", httpOrigin+"/api/"+route, strings.NewReader(data))
	r.Header.Set("Content-Type", "application/json")
	return r
}

func TestSessionHTTPFailures(t *testing.T) {
	fail := syntheticSession()
	h := testSessionHandler(t, httpOrigin, func(string, Request) Outcome { return fail })
	for _, status := range []int{400, 401, 403, 409, 429, 503, 504} {
		fail.Status, fail.Message = status, "提交失败"
		body := httpLogin + strings.Repeat(" ", 16384-len(httpLogin))
		w := serveSession(t, h, credentialRequest("login", body), status)
		want := ""
		if status == 503 || status == 504 {
			want = "1"
		}
		if w.Body.String() != `{"error":"提交失败"}` || w.Header().Get("Retry-After") != want {
			t.Errorf("incorrect public error or backpressure mapping for %d", status)
		}
	}
	// Do not issue or rotate a cookie when the backend response is incomplete
	// or includes staff access outside this member-only exercise.
	for _, alter := range []func(*Outcome){
		func(o *Outcome) { o.Token = "not a session token" },
		func(o *Outcome) { o.User = nil },
		func(o *Outcome) { o.User.Staff = true },
		func(o *Outcome) { o.User.Roles = []string{"owner"} },
		func(o *Outcome) { o.User.Permissions = []string{"*"} },
		func(o *Outcome) { o.State = json.RawMessage(`{"invalid"`) },
	} {
		fail = syntheticSession()
		alter(&fail)
		serveSession(t, h, credentialRequest("register", httpLogin), 503)
	}
}

func TestSessionHTTPAttemptLimits(t *testing.T) {
	out := Outcome{Status: 401, Message: "用户名或密码不正确"}
	h := testSessionHandler(t, httpOrigin, func(string, Request) Outcome { return out })
	for i := range 8 {
		r := credentialRequest("login", httpLogin)
		r.RemoteAddr = "192.0.2.1:" + strconv.Itoa(4000+i)
		r.Header.Set("X-Swan-Client-IP", "192.0.2."+strconv.Itoa(i+1))
		r.Header.Set("X-Forwarded-For", "198.51.100."+strconv.Itoa(i+1))
		serveSession(t, h, r, 401)
	}
	r := credentialRequest("login", strings.Replace(httpLogin, "Member", "  ｍＥＭＢＥＲ  ", 1))
	r.RemoteAddr = "[::ffff:192.0.2.1]:8000"
	serveSession(t, h, r, 429)
	r = credentialRequest("login", httpLogin)
	r.RemoteAddr = "192.0.2.2:8000"
	serveSession(t, h, r, 401)
	r = credentialRequest("login", strings.Replace(httpLogin, "Member", "Other", 1))
	r.RemoteAddr = "192.0.2.1:8000"
	serveSession(t, h, r, 401)

	out = syntheticSession()
	h = testSessionHandler(t, httpOrigin, func(string, Request) Outcome { return out })
	for range 25 {
		serveSession(t, h, credentialRequest("register", httpLogin), 200)
	}
	serveSession(t, h, credentialRequest("register", httpLogin), 429)
	// Successful logins reset only their name bucket. Both operations count
	// toward the peer's shared burst limit, including the rejected signup.
	for range 34 {
		serveSession(t, h, credentialRequest("login", httpLogin), 200)
	}
	serveSession(t, h, credentialRequest("login", httpLogin), 429)
}

func TestSessionHTTPConcurrentAttempts(t *testing.T) {
	h := testSessionHandler(t, httpOrigin, func(string, Request) Outcome {
		return Outcome{Status: 401, Message: "用户名或密码不正确"}
	})
	results := make(chan int, 20)
	for range cap(results) {
		go func() {
			w := httptest.NewRecorder()
			h.ServeHTTP(w, credentialRequest("login", httpLogin))
			results <- w.Code
		}()
	}
	counts := make(map[int]int)
	for range cap(results) {
		counts[<-results]++
	}
	if counts[401] != 8 || counts[429] != 12 {
		t.Fatalf("unexpected concurrent admissions %v", counts)
	}
}

func TestSessionHTTPExpiredAttempt(t *testing.T) {
	g := attemptGuard{buckets: make(map[[32]byte]*attemptBucket)}
	start := time.Unix(0, 0)
	clear, message := g.spend("account", 1, time.Minute, start)
	if message != "" {
		t.Fatal(message)
	}
	if _, message = g.spend("account", 1, time.Minute, start.Add(time.Minute)); message != "" {
		t.Fatal("counter did not expire")
	}
	clear()
	if _, message = g.spend("account", 1, time.Minute, start.Add(time.Minute)); message == "" {
		t.Fatal("a delayed login success cleared a newer attempt")
	}
}

func TestSessionHTTPGuardCapacity(t *testing.T) {
	g := attemptGuard{buckets: make(map[[32]byte]*attemptBucket)}
	start := time.Unix(0, 0)
	for i := range 50000 {
		if _, message := g.spend(strconv.Itoa(i), 1, time.Minute, start); message != "" {
			t.Fatalf("counter %d rejected before reaching the limit", i)
		}
	}
	if _, message := g.spend("new", 1, time.Minute, start); message != "请求繁忙，请稍后再试。" {
		t.Fatal("did not reject new key when counters were full")
	}
	if _, message := g.spend("new", 1, time.Minute, start.Add(time.Minute)); message != "" || len(g.buckets) != 1 {
		t.Fatal("expired counters not reclaimed")
	}
}
