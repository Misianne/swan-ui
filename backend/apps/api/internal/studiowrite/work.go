// Package studiowrite rehearses the free source-project portion of Studio
// against the disposable PostgreSQL pilot. It registers no HTTP routes.
package studiowrite

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	maxSafe      = 1<<53 - 1
	parentPrefix = "/community?item="
)

var (
	ErrInvalid         = errors.New("invalid studio request")
	ErrUnauthenticated = errors.New("inactive session")
	ErrForbidden       = errors.New("unsupported or restricted work")
	ErrNotFound        = errors.New("work or revision not found")
	ErrConflict        = errors.New("account, source or version changed")
	ErrLimit           = errors.New("studio limit reached")
	ErrUnavailable     = errors.New("studio unavailable")

	workID        = regexp.MustCompile("^sw-[0-9a-f]{20}$")
	accountID     = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
	sessionDigest = regexp.MustCompile("^[0-9a-f]{64}$")
	categories    = strings.Fields("buttons forms pickers navigation overlays feedback cards icons layout typography backgrounds effects media video charts tables ai hero sections auth onboarding pricing commerce code other")
)

// Session.Expected is an account guard, never the authority for ownership.
type Session struct{ Digest, Expected string }

type Work struct {
	Kind            string `json:"kind"`
	Origin          string `json:"origin"`
	Title           string `json:"title"`
	Description     string `json:"description"`
	Credit          string `json:"credit"`
	Author          string `json:"author"`
	Category        string `json:"category"`
	Tags            string `json:"tags"`
	Source          string `json:"source"`
	Changes         string `json:"changes"`
	Format          string `json:"format"`
	License         string `json:"license"`
	AI              bool   `json:"ai"`
	Price           int64  `json:"price,omitempty"`
	OriginalLicense string `json:"originalLicense,omitempty"`
	OriginalEdition int64  `json:"originalEdition,omitempty"`
}

type Edit struct {
	Action, ID    string
	Version       int64
	Work          Work
	Code          string
	Rights        bool
	Revision      int64 // restore only
	ParentEdition int64 // required for an on-site remix submission
}

type Result struct {
	ID, Status       string
	Version, Updated int64
}

type Draft struct {
	Result
	Work                  Work
	Creator, Reason, Code string
	Picture               bool
	CoverStatus           string
}

type Revision struct {
	Version, Updated int64
	Format           string
}

func space(ch rune) bool {
	return ch == '\ufeff' || ch != '\u0085' && unicode.IsSpace(ch)
}

func trim(s string) string { return strings.TrimFunc(s, space) }

func normalizeTags(raw string) (string, bool) {
	tags := []string{}
	for _, t := range strings.FieldsFunc(raw, func(ch rune) bool { return space(ch) || strings.ContainsRune(",，、#", ch) }) {
		if !slices.Contains(tags, t) {
			tags = append(tags, t)
		}
		if len(tags) > 6 || units(t) > 22 {
			return "", false
		}
	}
	return strings.Join(tags, ", "), units(strings.Join(tags, ",")) <= 135
}

func openLicense(name string) bool {
	return name == "MIT" || name == "Apache-2.0" || name == "CC BY 4.0" || name == "CC0"
}

func (w Work) supported() bool {
	return w.Format == "code" && w.Price == 0 && (w.Origin == "original" || w.Origin == "remix") &&
		(w.Source == "" || w.Origin == "remix" && strings.HasPrefix(w.Source, parentPrefix) && workID.MatchString(strings.TrimPrefix(w.Source, parentPrefix)))
}

// Derive fields from user-editable values only. Confirmation and parent
// edition are never imported from a restored or client-supplied summary.
func (w Work) normalized(code string, submit, rights, picture bool) (Work, error) {
	if w.Kind == "" {
		w.Kind = "component"
	}
	if w.Origin == "" {
		w.Origin = "original"
	}
	if w.Category == "" {
		w.Category = "other"
	}
	if w.License == "" {
		w.License = "reference"
	}
	w.OriginalLicense, w.OriginalEdition = "", 0
	if w.Origin == "original" {
		w.Author, w.Changes = "", ""
	}
	for _, field := range []struct {
		value *string
		limit int
	}{
		{&w.Title, 72}, {&w.Credit, 36}, {&w.Description, 720}, {&w.Tags, 140},
		{&w.Source, 650}, {&w.Author, 60}, {&w.Changes, 440},
	} {
		if !validText(*field.value, field.limit, false) {
			return Work{}, ErrInvalid
		}
		*field.value = trim(*field.value)
	}
	if !w.supported() {
		return Work{}, ErrForbidden
	}
	tags, ok := normalizeTags(w.Tags)
	if !ok || !slices.Contains(categories, w.Category) || (w.Kind != "component" && w.Kind != "site" && w.Kind != "inspiration") ||
		w.License != "reference" && !openLicense(w.License) || !validCode(code, submit) {
		return Work{}, ErrInvalid
	}
	w.Tags = tags
	w.AI = w.AI && openLicense(w.License)
	if submit && (!rights || !picture || w.Title == "" || w.Credit == "" || w.Description == "" ||
		strings.ContainsAny(w.Title+w.Credit+w.Author, "\r\n") ||
		w.Origin == "remix" && (w.Source == "" || w.Author == "" || w.Changes == "")) {
		return Work{}, ErrInvalid
	}
	return w, nil
}
