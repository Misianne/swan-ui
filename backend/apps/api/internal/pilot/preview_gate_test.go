package pilot

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ithtelab/swan-ui/backend/apps/api/internal/catalog"
	"github.com/ithtelab/swan-ui/backend/apps/api/internal/compiler"
	"github.com/ithtelab/swan-ui/backend/apps/api/internal/platform"
)

// Drive the guarded handler synchronously. No socket or database is needed.
func gateHandler(t *testing.T, app *App) http.Handler {
	t.Helper()
	gin.SetMode(gin.ReleaseMode)
	cfg, err := platform.Load(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	var server *platform.Server
	if app == nil {
		server, err = platform.New(cfg, nil, logger)
	} else {
		server, err = platform.NewWithRoutes(cfg, nil, logger, app.Routes)
	}
	if err != nil {
		t.Fatal(err)
	}
	return server.Handler()
}

func gateRequest(t *testing.T, handler http.Handler, method, path string, want int) []byte {
	t.Helper()
	addr := &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)}
	ctx := context.WithValue(t.Context(), http.LocalAddrContextKey, addr)
	req := httptest.NewRequestWithContext(ctx, method, "http://"+addr.String()+path, nil)
	if method == http.MethodPost {
		req.Header.Set("X-Swan-Pilot", "preview-v1")
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != want || w.Header().Get("Cache-Control") != "no-store" ||
		w.Header().Get("X-Content-Type-Options") != "nosniff" ||
		(want != 200 && w.Body.String() != `{"ok":false}`) {
		t.Fatalf("unexpected preview response, wanted %d, received %d", want, w.Code)
	}
	return w.Body.Bytes()
}

func TestPreviewGateDefaultClosed(t *testing.T) {
	handler := gateHandler(t, nil)
	gateRequest(t, handler, http.MethodGet, "/livez", 200)
	gateRequest(t, handler, http.MethodGet, "/api/community?item=alpha&preview=1", 404)
	for _, path := range []string{"/pilot/preview/alpha", "/api/studio/preview"} {
		gateRequest(t, handler, http.MethodPost, path, 404)
	}
}

// Change only the in-memory catalogue, after a real v1 build and before the
// route's final read. The child has no access to the grant or transition.
type gateCatalog struct {
	client    *compiler.Client
	revision  int64
	allowed   bool
	after     func()
	checkErr  error
	completed int
	checked   int64
}

func (g *gateCatalog) List(context.Context, int, int) ([]catalog.Resource, error) {
	return nil, errors.New("unexpected list")
}

func (g *gateCatalog) Source(_ context.Context, id string) (catalog.Resource, string, error) {
	if !g.allowed || id != "alpha" {
		return catalog.Resource{}, "", catalog.ErrNotFound
	}
	// Identical source bytes across revisions must not renew an old grant.
	return catalog.Resource{ID: id, Revision: g.revision}, "export default () => <b>GateSample</b>", nil
}

func (g *gateCatalog) Compile(ctx context.Context, revision int64, source string) (compiler.Artifact, error) {
	artifact, err := g.client.Compile(ctx, revision, source)
	if err != nil || !strings.Contains(artifact.Code, "GateSample") || revision != g.revision {
		return compiler.Artifact{}, compiler.ErrUnavailable
	}
	g.completed++
	if g.after != nil {
		g.after()
	}
	return artifact, nil
}

func (g *gateCatalog) CanDeliver(_ context.Context, id string, revision int64) (bool, error) {
	g.checked = revision
	return g.allowed && id == "alpha" && revision == g.revision, g.checkErr
}

func TestPreviewGateRealDelivery(t *testing.T) {
	if os.Getenv("SWAN_PREVIEW_GATE_TEST") != "1" {
		t.Skip("run node tools/pilot/preview-gate/run.mjs for the real compiler")
	}
	script, err := filepath.Abs("../../../../services/compiler/main.mjs")
	if err != nil {
		t.Fatal(err)
	}
	client, err := compiler.New(t.Context(), script)
	if err != nil {
		t.Fatal("compiler startup failed")
	}
	defer client.Close()
	g := &gateCatalog{client: client, revision: 1, allowed: true}
	handler := gateHandler(t, &App{Catalog: g, Compiler: g})
	preview := func(status int, after func()) {
		t.Helper()
		g.after, g.checked = after, 0
		completed, checked := g.completed, int64(0)
		if g.allowed {
			completed++
			checked = g.revision
		}
		body := gateRequest(t, handler, http.MethodPost, "/pilot/preview/alpha", status)
		if g.completed != completed || g.checked != checked {
			t.Fatal("unexpected build count or delivery revision")
		}
		if status == 200 {
			var result struct {
				Revision int64
				Artifact compiler.Artifact
			}
			if json.Unmarshal(body, &result) != nil || result.Revision != checked ||
				!strings.Contains(result.Artifact.Code, "GateSample") {
				t.Fatal("missing current artifact")
			}
		}
	}
	preview(200, nil)
	preview(404, func() { g.revision++ })
	preview(200, nil)
	preview(404, func() { g.allowed = false })
	preview(404, nil)
	g.allowed = true
	preview(503, func() { g.checkErr = errors.New("catalogue unavailable") })
	g.checkErr = nil
	preview(200, nil)
}
