package generationjob

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func selection() Selection {
	return Selection{"sw-" + strings.Repeat("a", 20), 2, "sw-" + strings.Repeat("b", 20), 17, "controls", "zh"}
}

func key(n int) string { return fmt.Sprintf("mock-request-%04d", n) }

type trial struct {
	*Store
	s    Session
	now  time.Time
	data snapshot
}

func newTrial() *trial {
	f := &trial{NewMock(), Session{Expected: "author"}, time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC),
		snapshot{version: 2, edition: 17, code: true, signature: "one"}}
	f.Store.now = func() time.Time { return f.now }
	f.inspect = func(context.Context, Session, Selection) (snapshot, error) { return f.data, nil }
	return f
}

func (f *trial) start(t *testing.T, index int) View {
	t.Helper()
	v, err := f.Start(t.Context(), f.s, key(index), selection())
	if err != nil || v.Task == "" || v.Phase != "queued" || v.Reason != "" {
		t.Fatal("start failed")
	}
	return v
}

func (f *trial) drive(t *testing.T, task string, events ...event) View {
	t.Helper()
	var v View
	var err error
	for _, e := range events {
		v, err = f.step(t.Context(), f.s, task, e)
		if err != nil || v.Task != task {
			t.Fatal("step failed")
		}
	}
	return v
}

func TestCancelFailureRetryAndLateReplies(t *testing.T) {
	f := newTrial()
	ctx, s := t.Context(), f.s
	for i, test := range []struct {
		events        []event
		phase, reason string
	}{
		{[]event{cancel}, "cancelled", ""},
		{[]event{generate, cancel}, "cancelled", ""},
		{[]event{generate, compile, cancel}, "cancelled", ""},
		{[]event{generate, compile, success, cancel}, "cancelled", ""},
		{[]event{generate, compile, success, reject}, "rejected", ""},
		{[]event{generate, compile, compileFailure}, "failed", "compile"},
		{[]event{generate, unavailable}, "failed", "unavailable"},
	} {
		v := f.start(t, i)
		end := f.drive(t, v.Task, test.events...)
		if end.Phase != test.phase || end.Reason != test.reason || end.Usage != (Usage{i + 1, quota}) {
			t.Fatal("terminal outcome")
		}
		if replay, err := f.Start(ctx, s, key(i), selection()); err != nil || replay != end {
			t.Fatal("old key reopened a task")
		}
		if f.drive(t, v.Task, success, generate, compile, compileFailure, cancel, reject, read) != end {
			t.Fatal("late response changed a terminal task")
		}
	}
	next := f.start(t, 7)
	if f.drive(t, next.Task, success, compile).Phase != "queued" {
		t.Fatal("skipped phase")
	}
	ready := f.drive(t, next.Task, generate, generate, compile, compile, success)
	if ready.Phase != "ready" || f.drive(t, next.Task, success, compileFailure, unavailable) != ready {
		t.Fatal("completion replay changed ready")
	}
	f.now = f.now.Add(review)
	if f.drive(t, next.Task, success).Phase != "expired" {
		t.Fatal("review deadline extended")
	}
	f.now = f.now.Add(timeout + time.Minute)
	if _, err := f.Start(ctx, s, key(7), selection()); err != ErrGone || len(f.jobs) != 0 {
		t.Fatal("discarded task restarted")
	}
}

func TestTimeoutAtEachPhase(t *testing.T) {
	for _, events := range [][]event{{read}, {generate}, {generate, compile}} {
		f := newTrial()
		task := f.start(t, 0).Task
		prior := f.drive(t, task, events...)
		f.now = f.now.Add(timeout - time.Nanosecond)
		if f.drive(t, task, read) != prior {
			t.Fatal("early timeout")
		}
		f.now = f.now.Add(time.Nanosecond)
		end := f.drive(t, task, success)
		if end.Phase != "failed" || end.Reason != "timeout" || f.drive(t, task, cancel) != end {
			t.Fatal("deadline lost")
		}
		next := f.start(t, 1)
		if next.Task == task || next.Usage.Used != 2 || f.drive(t, next.Task, generate, compile, success).Phase != "ready" {
			t.Fatal("retry failed")
		}
	}
}

func TestQuotaAndKeysSurviveDiscard(t *testing.T) {
	f := newTrial()
	ctx, s := t.Context(), f.s
	first := f.start(t, 0)
	if f.ledger[request{s.Expected, sha256.Sum256([]byte(key(0)))}].task != first.Task {
		t.Fatal("missing digest")
	}
	for i := 1; i < quota; i++ {
		if f.start(t, i).Usage.Used != i+1 {
			t.Fatal("incorrect daily use")
		}
	}
	f.DiscardJobs()
	if _, err := f.Start(ctx, s, key(0), selection()); err != ErrGone {
		t.Fatal("replayed discarded task")
	}
	changed := selection()
	changed.Locale = "ja"
	if _, err := f.Start(ctx, s, key(0), changed); err != ErrConflict {
		t.Fatal("reused key for changed request")
	}
	if _, err := f.Start(ctx, s, key(quota), selection()); err != ErrQuota {
		t.Fatal("discard reset usage")
	}
	if peer, err := f.Start(ctx, Session{Expected: "peer"}, key(0), selection()); err != nil || peer.Usage.Used != 1 {
		t.Fatal("owner namespace")
	}
	f.now = f.now.UTC().Truncate(24 * time.Hour).Add(24 * time.Hour)
	if v := f.start(t, quota); v.Usage.Used != 1 {
		t.Fatal("UTC day boundary")
	}
}

func TestRecheckSelection(t *testing.T) {
	for _, test := range []struct {
		change func(*snapshot)
		want   error
		reason string
	}{
		{func(v *snapshot) { v.pending = true }, ErrConflict, "changed"},
		{func(v *snapshot) { v.version++ }, ErrConflict, "changed"},
		{func(v *snapshot) { v.version = 0 }, ErrNotFound, "changed"},
		{func(v *snapshot) { v.code = false }, ErrInvalid, "changed"},
		{func(v *snapshot) { v.edition = 0 }, ErrDenied, "denied"},
		{func(v *snapshot) { v.edition++ }, ErrConflict, "changed"},
		{func(v *snapshot) { v.signature = "two" }, ErrConflict, "changed"},
	} {
		for _, steps := range [][]event{{read}, {generate}, {generate, compile}, {generate, compile, success}} {
			f := newTrial()
			task := f.start(t, 0).Task
			f.drive(t, task, steps...)
			test.change(&f.data)
			if v, err := f.Read(t.Context(), f.s, task); err != test.want || v != (View{}) {
				t.Fatal("material or draft change ignored")
			}
			end := f.drive(t, task, success)
			if end.Phase != "failed" || end.Reason != test.reason {
				t.Fatal("invalidated task resumed")
			}
		}
	}
}

func TestInvalidInputsAndDeniedStartsConsumeNothing(t *testing.T) {
	f := newTrial()
	ctx, s, q := t.Context(), f.s, selection()
	for _, change := range []func(*Selection){
		func(q *Selection) { q.ID = "missing" }, func(q *Selection) { q.Source = "unknown" },
		func(q *Selection) { q.Version = 1 << 53 }, func(q *Selection) { q.Edition = -1 },
		func(q *Selection) { q.Goal = "unsupported" }, func(q *Selection) { q.Locale = "other" },
	} {
		bad := q
		change(&bad)
		if _, err := f.Start(ctx, s, key(0), bad); err != ErrInvalid {
			t.Fatal("invalid selection accepted")
		}
	}
	for _, bad := range []string{"", strings.Repeat("a", 15), strings.Repeat("b", 81), key(0) + " "} {
		if _, err := f.Start(ctx, s, bad, q); err != ErrInvalid {
			t.Fatal("invalid key accepted")
		}
	}
	f.data.edition = 0
	if _, err := f.Start(ctx, s, key(0), q); err != ErrDenied || len(f.ledger) != 0 || len(f.jobs) != 0 {
		t.Fatal("denied reservation")
	}
	f.inspect = readSnapshot
	if _, err := f.Start(ctx, s, key(0), q); err != ErrUnauthenticated {
		t.Fatal("missing session")
	}
	s.Digest = strings.Repeat("b", 64)
	if _, err := f.Start(ctx, s, key(0), q); err != ErrUnavailable {
		t.Fatal("missing pool")
	}
}

func TestConcurrentDuplicateStarts(t *testing.T) {
	f := newTrial()
	ctx := t.Context()
	var wg sync.WaitGroup
	out := make(chan View, 32)
	for range cap(out) {
		wg.Go(func() {
			v, err := f.Start(ctx, f.s, key(0), selection())
			if err != nil {
				t.Error("concurrent start failed")
			}
			out <- v
		})
	}
	wg.Wait()
	close(out)
	first := <-out
	for v := range out {
		if v != first {
			t.Fatal("duplicate task")
		}
	}
	if first.Usage.Used != 1 || first.Task == "" || len(f.jobs) != 1 || len(f.ledger) != 1 {
		t.Fatal("duplicate reservation")
	}
}

func TestDisabledAndInterruptedRequests(t *testing.T) {
	ctx, s := t.Context(), Session{Expected: "author"}
	var disabled Store
	if _, err := disabled.Start(ctx, s, key(0), selection()); err != ErrUnavailable {
		t.Fatal("zero store accepted a task")
	}
	if _, err := disabled.Read(ctx, s, "unknown"); err != ErrUnavailable {
		t.Fatal("zero store returned a task")
	}
	f := newTrial()
	stopped, stop := context.WithCancel(ctx)
	stop()
	if _, err := f.Start(stopped, s, key(0), selection()); err != ErrUnavailable || len(f.ledger) != 0 {
		t.Fatal("interrupted reservation")
	}
	v := f.start(t, 0)
	if _, err := f.Cancel(stopped, s, v.Task); err != ErrUnavailable || f.drive(t, v.Task, read) != v {
		t.Fatal("interrupted action changed task")
	}
	f.inspect = readSnapshot
	for _, task := range []string{v.Task, "unknown"} {
		if _, err := f.Read(ctx, s, task); err != ErrUnauthenticated {
			t.Fatal("inactive session revealed task existence")
		}
	}
}

func TestCapacityReleasedAfterPruning(t *testing.T) {
	f := newTrial()
	for n := range maxJobs {
		f.jobs[key(n)] = &job{limit: f.now.Add(timeout)}
	}
	if _, err := f.Start(t.Context(), f.s, key(0), selection()); err != ErrUnavailable || len(f.ledger) != 0 {
		t.Fatal("capacity limit failed")
	}
	f.now = f.now.Add(timeout + review + time.Minute)
	if f.start(t, 0).Usage.Used != 1 || len(f.jobs) != 1 {
		t.Fatal("stale capacity retained")
	}
}

func TestCancelWhileResponseIsInFlight(t *testing.T) {
	f := newTrial()
	ctx := t.Context()
	task := f.start(t, 0).Task
	f.drive(t, task, generate, compile)
	var calls atomic.Int32
	entered, release := make(chan struct{}), make(chan struct{})
	f.inspect = func(context.Context, Session, Selection) (snapshot, error) {
		if calls.Add(1) == 1 {
			close(entered)
			<-release
		}
		return f.data, nil
	}
	out := make(chan View, 1)
	go func() {
		v, _ := f.step(ctx, f.s, task, success)
		out <- v
	}()
	<-entered
	stopped, err := f.Cancel(ctx, f.s, task)
	close(release)
	if err != nil || stopped.Phase != "cancelled" || <-out != stopped {
		t.Fatal("in-flight response replaced cancellation")
	}
}
