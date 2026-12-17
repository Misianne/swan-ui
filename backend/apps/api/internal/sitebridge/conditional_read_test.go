package sitebridge

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type syntheticAssetVersion struct {
	name string
	etag string
	body []byte
}

type upstreamObservation struct {
	method      string
	path        string
	ifNoneMatch string
	rangeHeader string
	ifRange     string
}

type conditionalAssetUpstream struct {
	contentType  string
	cacheControl string
	version      atomic.Pointer[syntheticAssetVersion]
	hits         atomic.Int32

	mu      sync.Mutex
	lastReq upstreamObservation
}

func newConditionalAssetUpstream(initial *syntheticAssetVersion) *conditionalAssetUpstream {
	u := &conditionalAssetUpstream{
		contentType:  "video/mp4",
		cacheControl: "public, max-age=3600",
	}
	u.version.Store(initial)
	return u
}

func (u *conditionalAssetUpstream) setVersion(v *syntheticAssetVersion) {
	u.version.Store(v)
}

func (u *conditionalAssetUpstream) hitCount() int32 {
	return u.hits.Load()
}

func (u *conditionalAssetUpstream) lastRequest() upstreamObservation {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.lastReq
}

// ServeHTTP mirrors the static media conditional/range conventions in
// prototype/server.mjs (serveMedia) using fixed in-memory byte slices.
func (u *conditionalAssetUpstream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	u.hits.Add(1)
	u.mu.Lock()
	u.lastReq = upstreamObservation{
		method:      r.Method,
		path:        r.URL.Path,
		ifNoneMatch: r.Header.Get("If-None-Match"),
		rangeHeader: r.Header.Get("Range"),
		ifRange:     r.Header.Get("If-Range"),
	}
	u.mu.Unlock()

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	ver := u.version.Load()
	size := len(ver.body)

	if matchesIfNoneMatch(r.Header.Get("If-None-Match"), ver.etag) {
		w.Header().Set("Cache-Control", u.cacheControl)
		w.Header().Set("ETag", ver.etag)
		w.Header().Set("Accept-Ranges", "bytes")
		w.WriteHeader(http.StatusNotModified)
		return
	}

	start, end := 0, size-1
	rangeHeader := r.Header.Get("Range")
	ifRange := r.Header.Get("If-Range")
	partial := false

	// HEAD describes the full resource. A stale If-Range also falls back to the full representation.
	if r.Method == http.MethodGet && hasBytesRangePrefix(rangeHeader) && (ifRange == "" || ifRange == ver.etag) {
		var ok bool
		start, end, ok = parseSingleByteRange(rangeHeader, size)
		if !ok {
			w.Header().Set("Accept-Ranges", "bytes")
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
			w.Header().Set("Content-Length", "0")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		partial = true
	}

	w.Header().Set("Cache-Control", u.cacheControl)
	w.Header().Set("ETag", ver.etag)
	w.Header().Set("Accept-Ranges", "bytes")
	if partial {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	}
	w.Header().Set("Content-Type", u.contentType)
	w.Header().Set("Content-Length", strconv.Itoa(end-start+1))
	if partial {
		w.WriteHeader(http.StatusPartialContent)
	} else {
		w.WriteHeader(http.StatusOK)
	}
	if r.Method == http.MethodHead || size == 0 {
		return
	}
	_, _ = w.Write(ver.body[start : end+1])
}

func matchesIfNoneMatch(header, etag string) bool {
	if header == "" {
		return false
	}
	for _, raw := range strings.Split(header, ",") {
		tag := strings.TrimSpace(raw)
		if tag == "*" || tag == etag || tag == "W/"+etag {
			return true
		}
	}
	return false
}

func hasBytesRangePrefix(rangeHeader string) bool {
	return len(rangeHeader) >= len("bytes=") && strings.EqualFold(rangeHeader[:len("bytes=")], "bytes=")
}

func parseSingleByteRange(rangeHeader string, size int) (int, int, bool) {
	if size <= 0 || !hasBytesRangePrefix(rangeHeader) {
		return 0, 0, false
	}
	spec := rangeHeader[len("bytes="):]
	startStr, endStr, found := strings.Cut(spec, "-")
	if !found || strings.Contains(endStr, "-") || (startStr == "" && endStr == "") {
		return 0, 0, false
	}
	if startStr == "" {
		suffix, err := strconv.Atoi(endStr)
		if err != nil || suffix <= 0 {
			return 0, 0, false
		}
		start := size - suffix
		if start < 0 {
			start = 0
		}
		return start, size - 1, true
	}
	start, err := strconv.Atoi(startStr)
	if err != nil || start < 0 {
		return 0, 0, false
	}
	end := size - 1
	if endStr != "" {
		parsedEnd, err := strconv.Atoi(endStr)
		if err != nil || parsedEnd < 0 {
			return 0, 0, false
		}
		if parsedEnd < end {
			end = parsedEnd
		}
	}
	if start > end {
		return 0, 0, false
	}
	return start, end, true
}

type capturedResponse struct {
	status        int
	header        http.Header
	body          []byte
	contentLength int64
}

func newDirectTestServer(t *testing.T, handler http.Handler) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	srv.Client().Timeout = 5 * time.Second
	srv.Client().Transport.(*http.Transport).DisableCompression = true
	srv.Client().CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return srv
}

func doAssetRequest(t *testing.T, srv *httptest.Server, method, path string, headers map[string]string) capturedResponse {
	t.Helper()
	req, err := http.NewRequest(method, srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return capturedResponse{
		status:        res.StatusCode,
		header:        res.Header.Clone(),
		body:          body,
		contentLength: res.ContentLength,
	}
}

func TestStaticConditionalAndRangeParity(t *testing.T) {
	const assetPath = "/film/swan-ui.mp4"

	v1 := &syntheticAssetVersion{
		name: "v1",
		etag: `"16-1001"`,
		body: []byte("0123456789abcdef"),
	}
	v2 := &syntheticAssetVersion{
		name: "v2",
		etag: `"24-2002"`,
		body: []byte("ABCDEFGHIJKLMNOPQRSTUVWX"),
	}

	directUpstream := newConditionalAssetUpstream(v1)
	bridgedUpstream := newConditionalAssetUpstream(v1)

	direct := newDirectTestServer(t, directUpstream)
	bridged := newSite(t, nil, bridgedUpstream.ServeHTTP)

	comparedHeaders := []string{
		"ETag",
		"Content-Type",
		"Content-Length",
		"Accept-Ranges",
		"Content-Range",
		"Cache-Control",
	}

	steps := []struct {
		name           string
		switchTo       *syntheticAssetVersion
		method         string
		reqHeaders     map[string]string
		wantStatus     int
		wantHeaders    map[string]string
		wantBody       []byte
		wantContentLen int64
	}{
		{
			name:       "1_initial_GET_v1",
			method:     http.MethodGet,
			wantStatus: http.StatusOK,
			wantHeaders: map[string]string{
				"ETag":           v1.etag,
				"Content-Type":   "video/mp4",
				"Content-Length": strconv.Itoa(len(v1.body)),
				"Accept-Ranges":  "bytes",
				"Content-Range":  "",
				"Cache-Control":  "public, max-age=3600",
			},
			wantBody:       v1.body,
			wantContentLen: int64(len(v1.body)),
		},
		{
			name:   "2_validator_hit_If_None_Match_304",
			method: http.MethodGet,
			reqHeaders: map[string]string{
				"If-None-Match": v1.etag,
			},
			wantStatus: http.StatusNotModified,
			wantHeaders: map[string]string{
				"ETag":           v1.etag,
				"Content-Type":   "",
				"Content-Length": "",
				"Accept-Ranges":  "bytes",
				"Content-Range":  "",
				"Cache-Control":  "public, max-age=3600",
			},
			wantBody:       nil,
			wantContentLen: 0,
		},
		{
			name:       "3_HEAD_v1",
			method:     http.MethodHead,
			wantStatus: http.StatusOK,
			wantHeaders: map[string]string{
				"ETag":           v1.etag,
				"Content-Type":   "video/mp4",
				"Content-Length": strconv.Itoa(len(v1.body)),
				"Accept-Ranges":  "bytes",
				"Content-Range":  "",
				"Cache-Control":  "public, max-age=3600",
			},
			wantBody:       nil,
			wantContentLen: int64(len(v1.body)),
		},
		{
			name:   "4_valid_Range_206",
			method: http.MethodGet,
			reqHeaders: map[string]string{
				"Range": "bytes=2-7",
			},
			wantStatus: http.StatusPartialContent,
			wantHeaders: map[string]string{
				"ETag":           v1.etag,
				"Content-Type":   "video/mp4",
				"Content-Length": "6",
				"Accept-Ranges":  "bytes",
				"Content-Range":  "bytes 2-7/16",
				"Cache-Control":  "public, max-age=3600",
			},
			wantBody:       v1.body[2:8],
			wantContentLen: 6,
		},
		{
			name:     "5_stale_If_Range_after_v2_switch_200",
			switchTo: v2,
			method:   http.MethodGet,
			reqHeaders: map[string]string{
				"If-Range": v1.etag,
				"Range":    "bytes=2-7",
			},
			wantStatus: http.StatusOK,
			wantHeaders: map[string]string{
				"ETag":           v2.etag,
				"Content-Type":   "video/mp4",
				"Content-Length": strconv.Itoa(len(v2.body)),
				"Accept-Ranges":  "bytes",
				"Content-Range":  "",
				"Cache-Control":  "public, max-age=3600",
			},
			wantBody:       v2.body,
			wantContentLen: int64(len(v2.body)),
		},
		{
			name:   "6_out_of_bounds_Range_416",
			method: http.MethodGet,
			reqHeaders: map[string]string{
				"Range": "bytes=100-120",
			},
			wantStatus: http.StatusRequestedRangeNotSatisfiable,
			wantHeaders: map[string]string{
				"ETag":           "",
				"Content-Type":   "",
				"Content-Length": "0",
				"Accept-Ranges":  "bytes",
				"Content-Range":  fmt.Sprintf("bytes */%d", len(v2.body)),
				"Cache-Control":  "",
			},
			wantBody:       nil,
			wantContentLen: 0,
		},
	}

	var wantTotalHits int32
	for _, step := range steps {
		// A filtered -run still needs earlier version changes, but skips their requests.
		if step.switchTo != nil {
			directUpstream.setVersion(step.switchTo)
			bridgedUpstream.setVersion(step.switchTo)
		}
		t.Run(step.name, func(t *testing.T) {
			wantTotalHits++
			directBefore := directUpstream.hitCount()
			bridgedBefore := bridgedUpstream.hitCount()

			directRes := doAssetRequest(t, direct, step.method, assetPath, step.reqHeaders)
			bridgedRes := doAssetRequest(t, bridged, step.method, assetPath, step.reqHeaders)

			directAfter := directUpstream.hitCount()
			bridgedAfter := bridgedUpstream.hitCount()
			directDelta := directAfter - directBefore
			bridgedDelta := bridgedAfter - bridgedBefore

			if directRes.status != step.wantStatus || bridgedRes.status != step.wantStatus {
				t.Fatalf("status mismatch: direct=%d bridged=%d want=%d",
					directRes.status, bridgedRes.status, step.wantStatus)
			}

			// Verify expected proxy-only header difference explicitly without altering business behavior.
			if got := directRes.header.Get(handlerHeader); got != "" {
				t.Errorf("direct response unexpectedly carried %s=%q", handlerHeader, got)
			}
			if got := strings.Join(bridgedRes.header.Values(handlerHeader), ","); got != "node" {
				t.Errorf("bridged response %s=%q, want %q", handlerHeader, got, "node")
			}
			if got := bridgedRes.header.Get(bridgeHost); got != "" {
				t.Errorf("bridged response leaked internal header %s=%q", bridgeHost, got)
			}

			for _, h := range comparedHeaders {
				directVals := directRes.header.Values(h)
				bridgedVals := bridgedRes.header.Values(h)
				if !slices.Equal(directVals, bridgedVals) {
					t.Errorf("header %s diverged: direct=%q bridged=%q", h, directVals, bridgedVals)
				}
				wantVal := step.wantHeaders[h]
				if got := directRes.header.Get(h); got != wantVal {
					t.Errorf("direct header %s=%q, want %q", h, got, wantVal)
				}
				if got := bridgedRes.header.Get(h); got != wantVal {
					t.Errorf("bridged header %s=%q, want %q", h, got, wantVal)
				}
			}

			if directRes.contentLength != step.wantContentLen || bridgedRes.contentLength != step.wantContentLen {
				t.Errorf("ContentLength mismatch: direct=%d bridged=%d want=%d",
					directRes.contentLength, bridgedRes.contentLength, step.wantContentLen)
			}

			bytesEqual := bytes.Equal(directRes.body, bridgedRes.body)
			if !bytesEqual {
				t.Errorf("body mismatch between direct (%q) and bridged (%q)", directRes.body, bridgedRes.body)
			}
			if !bytes.Equal(directRes.body, step.wantBody) || !bytes.Equal(bridgedRes.body, step.wantBody) {
				t.Errorf("body mismatch against expected: direct=%q bridged=%q want=%q",
					directRes.body, bridgedRes.body, step.wantBody)
			}

			if directDelta != 1 || bridgedDelta != 1 {
				t.Errorf("upstream hit delta mismatch: direct=+%d bridged=+%d, want +1 each",
					directDelta, bridgedDelta)
			}
			if directAfter != wantTotalHits || bridgedAfter != wantTotalHits {
				t.Errorf("upstream total hit count mismatch: direct=%d bridged=%d want=%d",
					directAfter, bridgedAfter, wantTotalHits)
			}

			directObs := directUpstream.lastRequest()
			bridgedObs := bridgedUpstream.lastRequest()
			if directObs != bridgedObs {
				t.Errorf("upstream observed different request fields: direct=%+v bridged=%+v", directObs, bridgedObs)
			}

			t.Logf(
				"step=%s method=%s status=(direct:%d, bridged:%d) ETag=(%q,%q) Content-Type=(%q,%q) Content-Length=(%q,%q) Accept-Ranges=(%q,%q) Content-Range=(%q,%q) Cache-Control=(%q,%q) X-Swan-Handler=(%q,%q) bodyLen=(%d,%d) bytesEqual=%t upstreamHits=(direct:+%d/%d, bridged:+%d/%d)",
				step.name,
				step.method,
				directRes.status, bridgedRes.status,
				directRes.header.Get("ETag"), bridgedRes.header.Get("ETag"),
				directRes.header.Get("Content-Type"), bridgedRes.header.Get("Content-Type"),
				directRes.header.Get("Content-Length"), bridgedRes.header.Get("Content-Length"),
				directRes.header.Get("Accept-Ranges"), bridgedRes.header.Get("Accept-Ranges"),
				directRes.header.Get("Content-Range"), bridgedRes.header.Get("Content-Range"),
				directRes.header.Get("Cache-Control"), bridgedRes.header.Get("Cache-Control"),
				directRes.header.Get(handlerHeader), bridgedRes.header.Get(handlerHeader),
				len(directRes.body), len(bridgedRes.body),
				bytesEqual,
				directDelta, directAfter,
				bridgedDelta, bridgedAfter,
			)
		})
	}
}
