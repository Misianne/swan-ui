// Package generationjob rehearses the local mock's job lifecycle. It has no
// routes, scheduler, model, compiler or draft writer.
package generationjob

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"sync"
	"time"
)

const (
	quota   = 12
	timeout = 15 * time.Second
	review  = 5 * time.Minute
	maxJobs = 512
)

var (
	ErrInvalid         = errors.New("invalid mock request")
	ErrUnauthenticated = errors.New("inactive session")
	ErrDenied          = errors.New("material unavailable")
	ErrNotFound        = errors.New("not found")
	ErrConflict        = errors.New("account, request or revision changed")
	ErrGone            = errors.New("mock task discarded")
	ErrQuota           = errors.New("daily mock quota reached")
	ErrUnavailable     = errors.New("mock unavailable")

	workPattern = regexp.MustCompile(`^sw-[a-f0-9]{20}$`)
	keyPattern  = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)
)

type Selection struct {
	ID           string
	Version      int64
	Source       string
	Edition      int64
	Goal, Locale string
}

func (q Selection) valid() bool {
	const safe = 1<<53 - 1
	return workPattern.MatchString(q.ID) && workPattern.MatchString(q.Source) &&
		q.Version > 0 && q.Version <= safe && q.Edition > 0 && q.Edition <= safe &&
		(q.Goal == "focus" || q.Goal == "controls") &&
		slices.Contains([]string{"zh", "en", "ko", "ja", "tr"}, q.Locale)
}

type Usage struct {
	Used  int `json:"used"`
	Quota int `json:"quota"`
}

// Even ready is a status only. No source, patch, proof or diagnostic crosses
// this boundary.
type View struct {
	Task   string `json:"task"`
	Phase  string `json:"phase"`
	Reason string `json:"reason,omitempty"`
	Usage  Usage  `json:"usage"`
}

type request struct {
	owner string
	key   [32]byte
}

type reservation struct {
	fingerprint [32]byte
	task        string
	started     time.Time
}

type job struct {
	owner          string
	selection      Selection
	signature      string
	phase, reason  string
	limit, expires time.Time
}

// A Store belongs to one disposable exercise. The usage ledger outlives
// DiscardJobs, but is never written to the 001 database.
type Store struct {
	mu      sync.Mutex
	jobs    map[string]*job
	ledger  map[request]reservation
	now     func() time.Time
	inspect func(context.Context, Session, Selection) (snapshot, error)
}

func NewMock() *Store {
	return &Store{jobs: make(map[string]*job), ledger: make(map[request]reservation), now: time.Now, inspect: readSnapshot}
}

func (m *Store) DiscardJobs() {
	m.mu.Lock()
	defer m.mu.Unlock()
	clear(m.jobs)
}

func (m *Store) usage(owner string, now time.Time) Usage {
	u := Usage{Quota: quota}
	midnight := now.UTC().Truncate(24 * time.Hour)
	for k, entry := range m.ledger {
		if k.owner == owner && !entry.started.Before(midnight) {
			u.Used++
		}
	}
	return u
}

// Start reserves exactly once per owner and key. A retry after cancellation or
// failure uses a fresh key. Reusing the old key only reads the old outcome.
func (m *Store) Start(ctx context.Context, s Session, key string, q Selection) (View, error) {
	if m == nil || m.inspect == nil {
		return View{}, ErrUnavailable
	}
	if !q.valid() || !keyPattern.MatchString(key) {
		return View{}, ErrInvalid
	}
	current, err := m.inspect(ctx, s, q)
	if err != nil {
		return View{}, err
	}
	k := request{s.Expected, sha256.Sum256([]byte(key))}
	raw, _ := json.Marshal(q)
	fingerprint := sha256.Sum256(raw)

	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil {
		return View{}, ErrUnavailable
	}
	now := m.now()
	m.prune(now)
	if prior, ok := m.ledger[k]; ok {
		if prior.fingerprint != fingerprint {
			return View{}, ErrConflict
		}
		if m.jobs[prior.task] == nil {
			return View{}, ErrGone
		}
		return m.apply(prior.task, current, read, now)
	}
	if err := current.check(q, ""); err != nil {
		return View{}, err
	}
	if len(m.jobs) >= maxJobs {
		return View{}, ErrUnavailable
	}
	u := m.usage(s.Expected, now)
	if u.Used >= quota {
		return View{}, ErrQuota
	}
	var id [16]byte
	rand.Read(id[:])
	id[6], id[8] = id[6]&0x0f|0x40, id[8]&0x3f|0x80
	h := hex.EncodeToString(id[:])
	task := h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
	m.ledger[k] = reservation{fingerprint, task, now}
	m.jobs[task] = &job{owner: s.Expected, selection: q, signature: current.signature, phase: "queued", limit: now.Add(timeout)}
	u.Used++
	return View{Task: task, Phase: "queued", Usage: u}, nil
}

func (m *Store) Read(ctx context.Context, s Session, task string) (View, error) {
	return m.step(ctx, s, task, read)
}

func (m *Store) Cancel(ctx context.Context, s Session, task string) (View, error) {
	return m.step(ctx, s, task, cancel)
}

func (m *Store) Reject(ctx context.Context, s Session, task string) (View, error) {
	return m.step(ctx, s, task, reject)
}

// Only the in-package rehearsal supplies synthetic worker responses. No
// caller-controlled code, text, events or arbitrary failure details.
type event int

const (
	read event = iota
	cancel
	reject
	generate
	compile
	success
	compileFailure
	unavailable
)

func (m *Store) step(ctx context.Context, s Session, task string, action event) (View, error) {
	if m == nil || m.inspect == nil {
		return View{}, ErrUnavailable
	}
	m.mu.Lock()
	j := m.jobs[task]
	// Authenticate even on a miss, without looking up another member's
	// selection. Invalid sessions must not reveal whether the task exists.
	var q Selection
	if j != nil && j.owner == s.Expected {
		q = j.selection
	}
	m.mu.Unlock()

	// Never hold the mutex during I/O. Cancellation or discard while a
	// response is being checked must win over late delivery.
	current, err := m.inspect(ctx, s, q)
	if err != nil {
		return View{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil {
		return View{}, ErrUnavailable
	}
	now := m.now()
	m.prune(now)
	if j == nil || j.owner != s.Expected || m.jobs[task] != j {
		return View{}, ErrNotFound
	}
	return m.apply(task, current, action, now)
}

func (m *Store) prune(now time.Time) {
	for task, j := range m.jobs {
		if !now.Before(j.limit.Add(review + time.Minute)) {
			delete(m.jobs, task)
		}
	}
}

func (j *job) active() bool {
	return j.phase == "queued" || j.phase == "generating" || j.phase == "compiling"
}

func (j *job) finish(phase, reason string) {
	j.phase, j.reason, j.signature = phase, reason, ""
}

// apply runs under the mutex. Time and terminal states take precedence over
// duplicate or out-of-order responses, including a completion after cancel.
func (m *Store) apply(task string, current snapshot, action event, now time.Time) (View, error) {
	j := m.jobs[task]
	switch {
	case j.active() && !now.Before(j.limit):
		j.finish("failed", "timeout")
	case j.phase == "ready" && !now.Before(j.expires):
		j.finish("expired", "")
	case action == cancel && (j.active() || j.phase == "ready"):
		j.finish("cancelled", "")
	case action == reject && j.phase == "ready":
		j.finish("rejected", "")
	case j.active() || j.phase == "ready":
		if err := current.check(j.selection, j.signature); err != nil {
			reason := "changed"
			if err == ErrDenied {
				reason = "denied"
			}
			j.finish("failed", reason)
			return View{}, err
		}
		switch {
		case action == generate && j.phase == "queued":
			j.phase = "generating"
		case action == compile && j.phase == "generating":
			j.phase = "compiling"
		case action == success && j.phase == "compiling":
			j.phase, j.expires = "ready", now.Add(review)
		case action == compileFailure && j.phase == "compiling":
			j.finish("failed", "compile")
		case action == unavailable && j.active():
			j.finish("failed", "unavailable")
		}
	}
	return View{task, j.phase, j.reason, m.usage(j.owner, now)}, nil
}
