package studiowrite

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func pack(p project) string {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if enc.Encode(p) != nil {
		panic("test project")
	}
	return strings.TrimSuffix(b.String(), "\n")
}

func bundle(label string) string {
	return pack(project{1, "src/App.tsx", []file{
		{"src/App.tsx", "import {Badge} from './组件/Badge'\nimport './styles/card.css'\nexport default () => <Badge />"},
		{"src/组件/Badge.tsx", "export const Badge=() => <b>" + label + "</b>\r\n"},
		{"src/styles/card.css", ".card { color: navy }"},
	}})
}

func TestNestedProject(t *testing.T) {
	for _, name := range []string{"src/组件/Badge.tsx", "@/Card 2.htm", "demo/Ünicode/Clock.mjs", "src/测试_1.jsx", "根/组件.ts", "demo/v1.2/index.js"} {
		if !validCode(pack(project{1, name, []file{{name, "hello"}}}), true) {
			t.Fatal("valid project rejected")
		}
	}
	for _, name := range []string{"a/../App.tsx", "/App.tsx", "X:\\App.tsx", "./src/app.ts", "src//app.js",
		"a/b/c/d/e/f/g/h/i.ts", "aux.jsx", "lpt¹.ts", "com3 .js", "NUL/main.ts",
		"example/.env.js", "node_modules/x.tsx", "lib/e\u0301.js", "App.jsx.", "src /App.jsx",
		"package.json", "nested/dist/output.js", "secret.json", "service-account-prod.json", "src/test.config.js", "src/types.d.ts", "src/app.jſ",
		strings.Repeat("x", 62) + ".js", strings.Repeat("dir/", 7) + strings.Repeat("x", 65) + ".tsx", "src/a.svg"} {
		if validPath(name) {
			t.Errorf("invalid path accepted: %s", name)
		}
	}
	if !validCode(bundle("雪🌨️"), true) {
		t.Fatal("nested source rejected")
	}
	base := project{1, "A.ts", []file{{"A.ts", "a"}}}
	for _, extra := range []file{{"a.TS", "a"}, {"A.ts/inner.jsx", "ok"}, {"x.js", "abc\x7f"}, {"b.js", "a\x00b"}, {"z.css", strings.Repeat("a", 96000)}} {
		if validCode(pack(project{1, "A.ts", append(base.Files, extra)}), false) {
			t.Fatal("invalid child accepted")
		}
	}
	for _, bad := range []string{
		`{"swanStudio":1,"entry":"A.ts","files":[{"path":"A.ts","content":"a","content":"b"}]}`,
		`{"swanStudio":1,"entry":"A.ts","files":[{"path":"A.ts","content":"\ud800"}]}`,
		`{"swanStudio":1,"entry":"A.ts","files":[],"files":[{"path":"A.ts","content":"a"}]}`,
		`{"swanStudio":1,"Entry":"A.ts","files":[{"path":"A.ts","content":"a"}]}`,
		pack(project{2, "A.ts", base.Files}), pack(project{1, "B.ts", base.Files}), pack(project{1, "a.css", []file{{"a.css", "a"}}}),
		strings.Repeat("a", 48001), string([]byte{0xff}), "x\r\n",
	} {
		if validCode(bad, false) {
			t.Fatal("invalid project accepted")
		}
	}
	p := project{1, "A.ts", []file{{"A.ts", strings.Repeat("🌿", 48000)}}}
	if !validCode(pack(p), true) {
		t.Fatal("UTF-16 boundary")
	}
	p.Files[0].Content += "x"
	if validCode(pack(p), true) {
		t.Fatal("UTF-16 overflow")
	}
	p.Files[0].Content = strings.Repeat("\n", 64000)
	if validCode(pack(p), true) {
		t.Fatal("transport limit")
	}
	p.Files[0].Content = " "
	if !validCode(pack(p), false) || validCode(pack(p), true) {
		t.Fatal("empty entry")
	}
	for i := 0; i < 12; i++ {
		p.Files = append(p.Files, file{string(rune('b'+i)) + ".ts", "x"})
	}
	if validCode(pack(p), false) {
		t.Fatal("file count")
	}
}

func TestWorkFields(t *testing.T) {
	w := Work{Title: "  Nested  ", Description: " Details ", Credit: " 著者  ", Tags: " UI，#UI、 代码 , Demo ", AI: true, Format: "code",
		OriginalEdition: 88, OriginalLicense: "MIT", Author: "untrusted", Changes: "changed"}
	v, err := w.normalized(bundle("one"), true, true, true)
	if err != nil || v.Title != "Nested" || v.Credit != "著者" || v.Description != "Details" || v.Tags != "UI, 代码, Demo" || v.AI ||
		v.Author != "" || v.Changes != "" || v.OriginalLicense != "" || v.OriginalEdition != 0 || v.License != "reference" {
		t.Fatal("field normalization")
	}
	for _, bad := range []Work{
		{Price: 1, Format: "code"}, {Format: "html"}, {Origin: "find", Format: "code"},
		{Origin: "remix", Format: "code", Source: "https://example.org/"}, {Format: "code", Category: "unknown"},
		{Format: "code", License: "unknown"}, {Format: "code", Tags: "1 2 3 4 5 6 7"}, {Format: "code", Title: strings.Repeat("🌿", 37)},
	} {
		if _, err := bad.normalized("abc", false, false, false); err == nil {
			t.Fatal("invalid metadata accepted")
		}
	}
	for _, args := range [][2]bool{{false, true}, {true, false}} {
		if _, err := w.normalized("abc", true, args[0], args[1]); err != ErrInvalid {
			t.Fatal("missing confirmation or cover")
		}
	}
}

func TestClosedBoundaries(t *testing.T) {
	ctx := context.Background()
	if d, err := Read(ctx, nil, Session{}, ""); err != ErrUnauthenticated || d != (Draft{}) {
		t.Fatal("anonymous read")
	}
	s := Session{strings.Repeat("a", 64), "actor"}
	if out, err := Change(ctx, nil, s, Edit{}); err != ErrUnavailable || out != (Result{}) {
		t.Fatal("no pool")
	}
	if code, err := PublicCode(ctx, nil, "sw-"+strings.Repeat("b", 20), 2, true); err != ErrUnavailable || code != "" {
		t.Fatal("no public pool")
	}
	if !retryable(&pgconn.PgError{Code: "40001"}) || !retryable(&pgconn.PgError{Code: "40P01"}) ||
		retryable(&pgconn.PgError{Code: "23514"}) || retryable(errors.New("ambiguous result")) {
		t.Fatal("retry rules")
	}
}
