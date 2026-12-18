package studiowrite

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/language"
	"golang.org/x/text/unicode/norm"
)

// Limits in the editor are UTF-16 code units. Path labels use Unicode scalar
// values, matching the /u regular expression in lab-project.ts.
func units(s string) int {
	n := 0
	for _, ch := range s {
		n++
		if ch > 0xffff {
			n++
		}
	}
	return n
}

func validText(s string, limit int, allowCR bool) bool {
	if len(s) > limit*3 || !utf8.ValidString(s) || units(s) > limit {
		return false
	}
	for _, ch := range s {
		if ch == 127 || ch < 32 && ch != '\t' && ch != '\n' && !(allowCR && ch == '\r') {
			return false
		}
	}
	return true
}

var (
	segment       = regexp.MustCompile("^[\\p{L}\\p{N}_@][\\p{L}\\p{M}\\p{N}_.@ -]{0,63}$")
	reserved      = regexp.MustCompile("(?i)^(?:(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\\.|$)|(?:node_modules|package\\.json|tsconfig\\.json|jsconfig\\.json|package-lock\\.json|.*\\.d\\.ts)$)")
	ignoredDir    = regexp.MustCompile("(?i)^(?:dist|build|coverage|out|vendor|target|__tests__|bower_components|__macosx)$")
	ignoredFile   = regexp.MustCompile("(?i)^(?:(?:npm-shrinkwrap|(?:yarn|pnpm|bun|package)-lock|(?:ts|js)config(?:\\.[^/]+)?)\\.json|(?:.+\\.(?:config|spec|test|stories)|.*credentials?|.*secrets?|service-account.*|firebase-adminsdk.*)\\.[^.]+)$")
	extension     = regexp.MustCompile("(?i)\\.(?:html?|css|jsx?|mjs|tsx?|json)$")
	entryFile     = regexp.MustCompile("(?i)\\.(?:html?|jsx?|mjs|tsx?)$")
	projectMarker = regexp.MustCompile("^[\\s\\p{Z}\\x{feff}]*\\{[\\s\\p{Z}\\x{feff}]*\"swanStudio\"[\\s\\p{Z}\\x{feff}]*:")
)

func validPath(name string) bool {
	if units(name) > 150 || !norm.NFC.IsNormalString(name) || !extension.MatchString(name) {
		return false
	}
	// Go folds non-ASCII characters such as long s into ASCII in (?i)
	// expressions. The editor's extension allowlist admits ASCII only.
	for _, ch := range name[strings.LastIndexByte(name, '.')+1:] {
		if ch > 127 {
			return false
		}
	}
	parts := strings.Split(name, "/")
	if len(parts) > 8 {
		return false
	}
	for i, p := range parts {
		if !segment.MatchString(p) || strings.HasSuffix(p, ".") || strings.HasSuffix(p, " ") || reserved.MatchString(p) ||
			i+1 < len(parts) && ignoredDir.MatchString(p) || ignoredFile.MatchString(p) {
			return false
		}
	}
	return true
}

type file struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}
type project struct {
	Studio int    `json:"swanStudio"`
	Entry  string `json:"entry"`
	Files  []file `json:"files"`
}

// Accept the editor's writeProject representation. Reject ambiguous duplicate
// fields, extra fields and aliases instead of silently rewriting the source.
// No filename is passed to the filesystem, a compiler or an interpreter.
func validCode(code string, submit bool) bool {
	if !validText(code, 128000, false) {
		return false
	}
	if !projectMarker.MatchString(code) {
		return units(code) <= 48000 && (!submit || trim(code) != "")
	}
	var p project
	if json.Unmarshal([]byte(code), &p) != nil || p.Studio != 1 || len(p.Files) < 1 || len(p.Files) > 12 || !entryFile.MatchString(p.Entry) {
		return false
	}
	var canonical bytes.Buffer
	enc := json.NewEncoder(&canonical)
	enc.SetEscapeHTML(false)
	if enc.Encode(p) != nil || strings.TrimSuffix(canonical.String(), "\n") != strings.NewReplacer("\u2028", "\\u2028", "\u2029", "\\u2029").Replace(code) {
		return false
	}
	lower := cases.Lower(language.Und)
	seen := make(map[string]bool)
	total, found := 0, false
	for _, f := range p.Files {
		if !validPath(f.Path) || !validText(f.Content, 96000, true) {
			return false
		}
		total += units(f.Content)
		name := lower.String(f.Path)
		if total > 96000 || seen[name] {
			return false
		}
		seen[name] = true
		if f.Path == p.Entry {
			found = !submit || trim(f.Content) != ""
		}
	}
	for name := range seen {
		for i, ch := range name {
			if ch == '/' && seen[name[:i]] {
				return false
			}
		}
	}
	return found
}
