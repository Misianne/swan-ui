package compiler

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const syntheticWorker = `
import {createInterface} from 'node:readline';
import {realpathSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
if (Object.keys(process.env).some(k => k.toUpperCase() !== 'SYSTEMROOT') ||
    process.argv.length !== 2 || realpathSync('.') !== realpathSync(dirname(process.argv[1]))) process.exit(2);
const ids = new Set();
for await (const line of createInterface({ input: process.stdin })) {
  const {version, kind, requestId, revision, message} = JSON.parse(line);
  const file = message.files[0];
  if (version !== 1 || kind !== 'studio' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId) ||
      ids.has(requestId) || !Number.isSafeInteger(revision) || revision < 1 ||
      message.type !== 'compile' || message.entry !== 'Main.tsx' || message.files.length !== 1 ||
      file.path !== message.entry || message.dependencies.length ||
      !Number.isSafeInteger(message.deadlineMs)) process.exit(3);
  // Windows Go and Node sample the wall clock at different resolutions.
  // Go enforces the actual five-second limit with a context.
  if (message.deadlineMs > Date.now() + 5050) process.exit(3);
  ids.add(requestId);
  const res = {version, kind, requestId, revision, message: {
    type: 'result', status: 'ok', artifact: {code: file.content, styles: String(ids.size)}
  }};
  switch (file.content) {
    case 'hold': writeFileSync('started', '1'); continue;
    case 'exit': process.exit(4);
    case 'oversize': process.stdout.write('x'.repeat((4 << 20) + 1)); continue;
    case 'stale': res.revision--; break;
    case 'wrong': res.requestId += '_'; break;
    case 'partial': process.stdout.write(JSON.stringify(res), () => process.exit()); continue;
  }
  process.stdout.write(JSON.stringify(res) + '\n');
}
`

func newWorker(t *testing.T, ctx context.Context, contents string) *Client {
	t.Helper()
	script := filepath.Join(t.TempDir(), "main.mjs")
	if err := os.WriteFile(script, []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
	c, err := New(ctx, script)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func TestWorkerReuseAndIsolation(t *testing.T) {
	if timeout != 5*time.Second {
		t.Fatal("unexpected compiler budget")
	}
	t.Setenv("DATABASE_URL", "synthetic")
	t.Setenv("SWAN_API_LISTEN", "synthetic")
	t.Setenv("NODE_OPTIONS", "--invalid-if-inherited")
	c := newWorker(t, t.Context(), syntheticWorker)
	source := "export default () => <b>示例</b>\n// text"
	for _, count := range []string{"1", "2"} {
		got, err := c.Compile(t.Context(), 2, source)
		if err != nil || got != (Artifact{Code: source, Styles: count}) {
			t.Fatalf("worker reuse failed at request %s: %v", count, err)
		}
	}
}

func TestInvalidInputs(t *testing.T) {
	if _, err := New(t.Context(), "main.mjs"); err != ErrInvalid {
		t.Fatal("accepted relative path")
	}
	if _, err := New(t.Context(), filepath.Join(t.TempDir(), "missing.mjs")); err != ErrUnavailable {
		t.Fatal("missing script should yield a generic error")
	}
	c := newWorker(t, t.Context(), syntheticWorker)
	for _, tc := range []struct {
		revision int64
		source   string
	}{
		{0, "x"}, {1 << 53, "x"}, {1, ""}, {1, "\xff"},
		{1, strings.Repeat("x", maxSource+1)}, {1, strings.Repeat("\x00", maxRequest/6+1)},
	} {
		if _, err := c.Compile(t.Context(), tc.revision, tc.source); err != ErrInvalid {
			t.Fatalf("unexpected input error: %v", err)
		}
	}
	if _, err := c.Compile(t.Context(), 1<<53-1, strings.Repeat("<", maxSource)); err != nil {
		t.Fatalf("valid upper bound: %v", err)
	}
}

func TestWorkerFailureAndRecovery(t *testing.T) {
	c := newWorker(t, t.Context(), syntheticWorker)
	for _, source := range []string{"exit", "oversize", "stale", "wrong", "partial"} {
		worker := c.worker
		got, err := c.Compile(t.Context(), 2, source)
		if err != ErrUnavailable || got != (Artifact{}) {
			t.Fatalf("%s: invalid response escaped", source)
		}
		select {
		case <-worker.done:
		default:
			t.Fatal("worker was not reaped")
		}
		if _, err := c.Compile(t.Context(), 2, "recovered"); err != nil {
			t.Fatalf("%s: could not restart: %v", source, err)
		}
	}
}

func TestIdleWorkerRestart(t *testing.T) {
	c := newWorker(t, t.Context(), syntheticWorker)
	worker := c.worker
	worker.kill()
	<-worker.done
	if _, err := c.Compile(t.Context(), 1, "restart"); err != nil || c.worker == worker {
		t.Fatalf("idle exit was not recovered: %v", err)
	}
}

func submit(c *Client, ctx context.Context, source string) <-chan error {
	result := make(chan error, 1)
	go func() {
		_, err := c.Compile(ctx, 1, source)
		result <- err
	}()
	return result
}

func waitFor(t *testing.T, ready func() bool) {
	t.Helper()
	end := time.Now().Add(3 * time.Second)
	for !ready() {
		if time.Now().After(end) {
			t.Fatal("condition not reached")
		}
		time.Sleep(time.Millisecond)
	}
}

func TestBoundedQueueAndCancellation(t *testing.T) {
	c := newWorker(t, t.Context(), syntheticWorker)
	active, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := submit(c, active, "hold")
	waitFor(t, func() bool {
		_, err := os.Stat(filepath.Join(filepath.Dir(c.script), "started"))
		return err == nil
	})
	queued, abandon := context.WithCancel(t.Context())
	defer abandon()
	second := submit(c, queued, "abandoned")
	third := submit(c, t.Context(), "next")
	waitFor(t, func() bool { return len(c.admitted) == 3 })
	if _, err := c.Compile(t.Context(), 1, "overflow"); err != ErrBusy {
		t.Fatalf("full queue: %v", err)
	}
	abandon()
	if err := <-second; err != context.Canceled {
		t.Fatalf("queued cancellation: %v", err)
	}
	short, expire := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer expire()
	if _, err := c.Compile(short, 1, "expire"); err != ErrTimeout {
		t.Fatalf("queue deadline: %v", err)
	}
	cancel()
	if err := <-first; err != context.Canceled {
		t.Fatalf("active cancellation: %v", err)
	}
	if err := <-third; err != nil {
		t.Fatalf("next request: %v", err)
	}
}

func TestCancelActiveRevisionAndRetry(t *testing.T) {
	// Hold A only on the first worker. Its marker survives the restart so the
	// same revision can be retried. Echo the wire revision in the artifact.
	c := newWorker(t, t.Context(), `
import {createInterface} from 'node:readline';
import {existsSync, writeFileSync} from 'node:fs';
for await (const line of createInterface({input: process.stdin})) {
  const {version, kind, requestId, revision, message} = JSON.parse(line);
  if (revision === 1 && !existsSync('started')) {
    writeFileSync('started', '1');
    continue;
  }
  const artifact = {code: message.files[0].content, styles: String(revision)};
  process.stdout.write(JSON.stringify({version, kind, requestId, revision,
    message: {type: 'result', status: 'ok', artifact}}) + '\n');
}
`)
	const (
		a = "export default () => <b>A</b>"
		b = "export default () => <b>B</b>"
	)
	type result struct {
		artifact Artifact
		err      error
	}
	compile := func(ctx context.Context, revision int64, source string) <-chan result {
		ch := make(chan result, 1)
		go func() {
			got, err := c.Compile(ctx, revision, source)
			ch <- result{got, err}
		}()
		return ch
	}

	worker := c.worker
	active, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := compile(active, 1, a)
	waitFor(t, func() bool {
		_, err := os.Stat(filepath.Join(filepath.Dir(c.script), "started"))
		return err == nil
	})
	second := compile(t.Context(), 2, b)
	waitFor(t, func() bool { return len(c.admitted) == 2 })
	cancel()
	if got := <-first; got.err != context.Canceled || got.artifact != (Artifact{}) {
		t.Fatalf("expected canceled A without an artifact, got error %v", got.err)
	}
	select {
	case <-worker.done:
	default:
		t.Fatal("canceled worker still running")
	}
	if got := <-second; got.err != nil || got.artifact != (Artifact{Code: b, Styles: "2"}) {
		t.Fatalf("queued B did not return its own artifact: %v", got.err)
	}
	if got, err := c.Compile(t.Context(), 1, a); err != nil || got != (Artifact{Code: a, Styles: "1"}) {
		t.Fatalf("retry of A did not return its own artifact: %v", err)
	}
	if got, err := c.Compile(t.Context(), 2, b); err != nil || got != (Artifact{Code: b, Styles: "2"}) {
		t.Fatalf("repeated B did not return its own artifact: %v", err)
	}
}

func TestDeadlineInterruptsBlockedWrite(t *testing.T) {
	c := newWorker(t, t.Context(), "setInterval(() => {}, 1000)")
	worker := c.worker
	ctx, cancel := context.WithTimeout(t.Context(), 400*time.Millisecond)
	defer cancel()
	if _, err := c.Compile(ctx, 1, strings.Repeat("x", maxSource)); err != ErrTimeout {
		t.Fatalf("blocked write: %v", err)
	}
	select {
	case <-worker.done:
	default:
		t.Fatal("timed-out worker was not reaped")
	}
}

func TestParentCancellationReapsIdleWorker(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	c := newWorker(t, ctx, syntheticWorker)
	cancel()
	select {
	case <-c.worker.done:
	case <-time.After(2 * time.Second):
		t.Fatal("parent cancellation left a worker alive")
	}
}

func TestCloseInterruptsActiveAndQueued(t *testing.T) {
	c := newWorker(t, t.Context(), syntheticWorker)
	worker := c.worker
	running := submit(c, t.Context(), "hold")
	waitFor(t, func() bool { return len(c.active) == 1 })
	queued := submit(c, t.Context(), "queued")
	waitFor(t, func() bool { return len(c.admitted) == 2 })
	closed := make(chan error, 2)
	for range 2 {
		go func() { closed <- c.Close() }()
	}
	if <-closed != nil || <-closed != nil {
		t.Fatal("close failed")
	}
	select {
	case <-worker.done:
	default:
		t.Fatal("worker still alive after close")
	}
	for _, result := range []<-chan error{running, queued} {
		if err := <-result; err != ErrUnavailable {
			t.Fatalf("client shutdown: %v", err)
		}
	}
	if _, err := c.Compile(t.Context(), 1, "late"); err != ErrUnavailable {
		t.Fatal("closed client accepted work")
	}
}

func TestCompilerIntegration(t *testing.T) {
	dir, err := filepath.Abs("../../../../services/compiler")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "node_modules")); os.IsNotExist(err) && os.Getenv("CI") != "true" {
		t.Skip("install backend/services/compiler dependencies with npm ci for the integration test")
	}
	c, err := New(t.Context(), filepath.Join(dir, "main.mjs"))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	worker := c.worker
	for i, source := range []string{
		"export default () => <",
		"import x from 'node:fs'; export default x",
		"export default import('https://example.invalid')",
	} {
		if artifact, err := c.Compile(t.Context(), int64(i+1), source); err != ErrInvalid || artifact != (Artifact{}) {
			t.Fatalf("expected a diagnostic for fixture %d: %v", i, err)
		}
	}
	artifact, err := c.Compile(t.Context(), 4, "export default () => <b>studio-fixture</b>")
	if err != nil || !strings.Contains(artifact.Code, "studio-fixture") || artifact.Styles != "" || c.worker != worker {
		t.Fatalf("persistent studio compilation failed: %v", err)
	}
}
