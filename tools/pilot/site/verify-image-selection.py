"""Verify client-side image-similarity selection, race handling, and Object URL cleanup.

Exercises only the isolated local site fixture started by verify-browser.py using
in-memory synthetic PNG/invalid files and controlled synthetic visual index payloads.
Never prints image bytes, blob Object URLs, or request bodies.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import math
import os
import re
import struct
import zlib
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parents[2]
SAMPLE_SIZE = 72
VECTOR_SIZE = 114
VISUAL_VERSION = 1

SYNTHETIC_FILES = {
    "red_a": "synthetic-red-a.png",
    "blue_b": "synthetic-blue-b.png",
    "geo_c": "synthetic-geo-c.png",
    "corrupt": "synthetic-corrupt.png",
    "corrupt_slow": "synthetic-corrupt-slow.png",
    "text": "synthetic-note.txt",
    "empty": "synthetic-empty.png",
}

SYNTHETIC_SNAPSHOTS = [
    {
        "id": "21st-aaaaaaaaaaaaaaaaaaaa",
        "title": "Synthetic Crimson Card",
        "category": "cards",
        "author": "synthetic-pilot",
        "tags": ["synthetic", "red", "card"],
        "image": False,
        "count": 1,
        "tile": "synth-red",
    },
    {
        "id": "21st-bbbbbbbbbbbbbbbbbbbb",
        "title": "Synthetic Cobalt Button",
        "category": "buttons",
        "author": "synthetic-pilot",
        "tags": ["synthetic", "blue", "button"],
        "image": False,
        "count": 1,
        "tile": "synth-blue",
    },
    {
        "id": "21st-cccccccccccccccccccc",
        "title": "Synthetic Emerald Layout",
        "category": "layout",
        "author": "synthetic-pilot",
        "tags": ["synthetic", "green", "yellow", "layout"],
        "image": False,
        "count": 1,
        "tile": "synth-geo",
    },
]


def load_verify_browser():
    spec = importlib.util.spec_from_file_location("verify_browser", SCRIPT_DIR / "verify-browser.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _png_chunk(kind: bytes, payload: bytes) -> bytes:
    crc = zlib.crc32(kind + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", crc)


def make_rgba_grid(width: int, height: int, pixel_fn) -> bytes:
    buf = bytearray(width * height * 4)
    offset = 0
    for y in range(height):
        for x in range(width):
            r, g, b, a = pixel_fn(x, y)
            buf[offset] = r
            buf[offset + 1] = g
            buf[offset + 2] = b
            buf[offset + 3] = a
            offset += 4
    return bytes(buf)


def encode_png_rgba(width: int, height: int, rgba: bytes) -> bytes:
    assert len(rgba) == width * height * 4
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        start = y * stride
        raw.extend(rgba[start : start + stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def js_round(value: float) -> int:
    return math.floor(value + 0.5)


def describe_pixels(rgba: bytes) -> bytes:
    """Mirror liquid-glass/src/site/collection/search-visual.ts describePixels()."""
    assert len(rgba) == SAMPLE_SIZE * SAMPLE_SIZE * 4
    sums = [0.0] * VECTOR_SIZE
    block = SAMPLE_SIZE // 6
    for y in range(SAMPLE_SIZE):
        for x in range(SAMPLE_SIZE):
            i = (y * SAMPLE_SIZE + x) * 4
            a = rgba[i + 3] / 255.0
            r = rgba[i] * a + 255.0 * (1.0 - a)
            g = rgba[i + 1] * a + 255.0 * (1.0 - a)
            b = rgba[i + 2] * a + 255.0 * (1.0 - a)
            light = 0.299 * r + 0.587 * g + 0.114 * b
            cell = (y // block) * 6 + (x // block)
            sums[cell] += light
            sums[cell + 36] += light * light
            large = 72 + ((y // (block * 2)) * 3 + (x // (block * 2))) * 3
            sums[large] += r
            sums[large + 1] += g
            sums[large + 2] += b
            hi = max(r, g, b)
            span = hi - min(r, g, b)
            if span < 24:
                sums[111 if light < 80 else 112 if light < 175 else 113] += 1.0
            else:
                if hi == r:
                    h = (g - b) / span
                elif hi == g:
                    h = 2.0 + (b - r) / span
                else:
                    h = 4.0 + (r - g) / span
                sums[99 + (js_round(h * 2.0) + 12) % 12] += 1.0

    result = bytearray(VECTOR_SIZE)
    count = block * block
    for i in range(36):
        avg = sums[i] / count
        result[i] = js_round(avg)
        result[i + 36] = js_round(2.0 * math.sqrt(max(0.0, sums[i + 36] / count - avg * avg)))
    for i in range(72, 99):
        result[i] = js_round(sums[i] / (count * 4))
    for i in range(99, VECTOR_SIZE):
        result[i] = js_round(255.0 * math.sqrt(sums[i] / (SAMPLE_SIZE * SAMPLE_SIZE)))
    return bytes(result)


def visual_score(a: bytes, b: bytes) -> int:
    diff = 0
    for i in range(VECTOR_SIZE):
        weight = 2 if i < 36 else 3 if i < 72 else 2 if i < 99 else 5
        diff += abs(a[i] - b[i]) * weight
    return 100000 - diff


def build_synthetic_inputs():
    red_rgba = make_rgba_grid(SAMPLE_SIZE, SAMPLE_SIZE, lambda _x, _y: (220, 38, 38, 255))
    blue_rgba = make_rgba_grid(SAMPLE_SIZE, SAMPLE_SIZE, lambda _x, _y: (37, 99, 235, 255))
    geo_rgba = make_rgba_grid(
        SAMPLE_SIZE,
        SAMPLE_SIZE,
        lambda x, y: (22, 163, 74, 255) if y < SAMPLE_SIZE // 2 else ((234, 179, 8, 255) if x < SAMPLE_SIZE // 2 else (15, 23, 42, 255)),
    )

    vectors = {
        "red_a": describe_pixels(red_rgba),
        "blue_b": describe_pixels(blue_rgba),
        "geo_c": describe_pixels(geo_rgba),
    }
    pngs = {
        "red_a": encode_png_rgba(SAMPLE_SIZE, SAMPLE_SIZE, red_rgba),
        "blue_b": encode_png_rgba(SAMPLE_SIZE, SAMPLE_SIZE, blue_rgba),
        "geo_c": encode_png_rgba(SAMPLE_SIZE, SAMPLE_SIZE, geo_rgba),
    }
    invalids = {
        "corrupt": b"NOT-A-VALID-PNG-SYNTHETIC-CORRUPT-BYTES-312",
        "corrupt_slow": b"SLOW-INVALID-PNG-SYNTHETIC-PAYLOAD-312",
        "text": b"synthetic plain text payload for issue 312",
        "empty": b"",
    }
    index_items = [
        [SYNTHETIC_SNAPSHOTS[0]["id"], "", base64.b64encode(vectors["red_a"]).decode("ascii")],
        [SYNTHETIC_SNAPSHOTS[1]["id"], "", base64.b64encode(vectors["blue_b"]).decode("ascii")],
        [SYNTHETIC_SNAPSHOTS[2]["id"], "", base64.b64encode(vectors["geo_c"]).decode("ascii")],
    ]
    visual_index_payload = {"version": VISUAL_VERSION, "items": index_items}

    expected_order = {}
    id_vectors = [
        (SYNTHETIC_SNAPSHOTS[0]["id"], vectors["red_a"]),
        (SYNTHETIC_SNAPSHOTS[1]["id"], vectors["blue_b"]),
        (SYNTHETIC_SNAPSHOTS[2]["id"], vectors["geo_c"]),
    ]
    for key, vec in vectors.items():
        ranked = sorted(id_vectors, key=lambda pair: visual_score(vec, pair[1]), reverse=True)
        expected_order[key] = [item_id for item_id, _ in ranked]

    return {
        "pngs": pngs,
        "invalids": invalids,
        "vectors": vectors,
        "visual_index": visual_index_payload,
        "expected_order": expected_order,
    }


INIT_INSTRUMENTATION = """
(() => {
  if (globalThis.ServiceWorkerContainer) {
    Object.defineProperty(ServiceWorkerContainer.prototype, 'register', {
      value: async () => { throw new Error('Service workers disabled for the local fixture') }
    })
  }

  const activeUrls = new Set()
  const stats = {
    created: 0,
    revoked: 0,
    revokedKnown: 0,
    duplicateRevokes: 0,
    unknownRevokes: 0,
  }
  const seenUrls = new Set()

  const origCreate = URL.createObjectURL.bind(URL)
  const origRevoke = URL.revokeObjectURL.bind(URL)

  URL.createObjectURL = function(obj) {
    const url = origCreate(obj)
    stats.created += 1
    activeUrls.add(url)
    seenUrls.add(url)
    return url
  }

  URL.revokeObjectURL = function(url) {
    stats.revoked += 1
    if (activeUrls.has(url)) {
      activeUrls.delete(url)
      stats.revokedKnown += 1
    } else if (seenUrls.has(url)) {
      stats.duplicateRevokes += 1
    } else {
      stats.unknownRevokes += 1
    }
    return origRevoke(url)
  }

  const decodeState = {
    holdRemaining: 0,
    gates: [],
    totalDecodes: 0,
  }
  const origDecode = HTMLImageElement.prototype.decode
  HTMLImageElement.prototype.decode = function() {
    const nativePromise = origDecode.call(this)
    decodeState.totalDecodes += 1
    if (decodeState.holdRemaining <= 0) {
      return nativePromise
    }
    decodeState.holdRemaining -= 1
    let releaseFn
    const gate = {
      id: decodeState.gates.length,
      nativeDone: false,
      nativeOk: null,
      released: false,
      release() {
        if (this.released) return
        this.released = true
        releaseFn()
      },
    }
    const waitGate = new Promise(resolve => { releaseFn = resolve })
    const settled = nativePromise.then(
      () => { gate.nativeDone = true; gate.nativeOk = true; return { ok: true } },
      err => { gate.nativeDone = true; gate.nativeOk = false; return { ok: false, err } },
    )
    decodeState.gates.push(gate)
    return Promise.all([settled, waitGate]).then(([res]) => {
      if (res.ok) return undefined
      throw res.err
    })
  }

  const imgSnapshots = new Map()

  Object.defineProperty(window, '__swanVisualAudit', {
    configurable: false,
    enumerable: false,
    value: {
      urlStats() {
        return {
          created: stats.created,
          revoked: stats.revoked,
          revokedKnown: stats.revokedKnown,
          activeCount: activeUrls.size,
          duplicateRevokes: stats.duplicateRevokes,
          unknownRevokes: stats.unknownRevokes,
        }
      },
      holdNextDecodes(n) {
        decodeState.holdRemaining = n
      },
      decodeStatus() {
        return {
          totalDecodes: decodeState.totalDecodes,
          holdRemaining: decodeState.holdRemaining,
          gates: decodeState.gates.map(g => ({
            id: g.id,
            nativeDone: g.nativeDone,
            nativeOk: g.nativeOk,
            released: g.released,
          })),
        }
      },
      releaseGate(id) {
        const g = decodeState.gates[id]
        if (!g) throw new Error('missing decode gate')
        g.release()
      },
      captureThumbSrc(key) {
        const img = document.querySelector('.sw-visual img')
        imgSnapshots.set(key, img ? img.getAttribute('src') : null)
        return Boolean(img && img.getAttribute('src'))
      },
      sameThumbSrc(key) {
        const img = document.querySelector('.sw-visual img')
        const current = img ? img.getAttribute('src') : null
        return Boolean(current) && current === imgSnapshots.get(key)
      },
    },
  })
})()
"""


class NetworkAudit:
    def __init__(self, synth):
        self.total_checked = 0
        self.leaks: list[str] = []
        self.visual_requests = 0
        self.snapshot_requests = 0
        self.forbidden_tokens = [name.lower() for name in SYNTHETIC_FILES.values()]
        self.forbidden_bytes = [
            b"\x89PNG\r\n\x1a\n",
            synth["invalids"]["corrupt"],
            synth["invalids"]["corrupt_slow"],
            synth["invalids"]["text"],
        ]
        self.forbidden_b64_prefixes = [
            base64.b64encode(synth["pngs"]["red_a"])[:32].decode("ascii"),
            base64.b64encode(synth["pngs"]["blue_b"])[:32].decode("ascii"),
            base64.b64encode(synth["pngs"]["geo_c"])[:32].decode("ascii"),
        ]

    def inspect_request(self, request):
        self.total_checked += 1
        parsed = urlsplit(request.url)
        if parsed.path == "/api/21st/visual":
            self.visual_requests += 1
        elif parsed.path == "/api/21st":
            self.snapshot_requests += 1

        lower_url = request.url.lower()
        if "blob:" in lower_url:
            self.leaks.append("leak:blob-in-url")
        for token in self.forbidden_tokens:
            if token in lower_url:
                self.leaks.append("leak:filename-in-url")

        for hname, hval in request.headers.items():
            hval_low = str(hval).lower()
            if "blob:" in hval_low:
                self.leaks.append(f"leak:blob-in-header:{hname}")
            for token in self.forbidden_tokens:
                if token in hval_low:
                    self.leaks.append(f"leak:filename-in-header:{hname}")

        body = request.post_data_buffer
        if body:
            for sig in self.forbidden_bytes:
                if sig and sig in body:
                    self.leaks.append("leak:payload-bytes-in-body")
            try:
                body_text = body.decode("utf-8", errors="ignore")
            except Exception:
                body_text = ""
            body_low = body_text.lower()
            if "blob:" in body_low:
                self.leaks.append("leak:blob-in-body")
            for token in self.forbidden_tokens:
                if token in body_low:
                    self.leaks.append("leak:filename-in-body")
            for prefix in self.forbidden_b64_prefixes:
                if prefix in body_text:
                    self.leaks.append("leak:png-b64-in-body")


def create_audited_context(browser, origin, synth, errors, console_issues, expected_statuses=None):
    expected_statuses = expected_statuses or set()
    net = NetworkAudit(synth)
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="reduce",
        viewport={"width": 1440, "height": 960},
        color_scheme="light",
    )
    context.set_default_timeout(15000)
    context.add_init_script(INIT_INSTRUMENTATION)

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            return route.continue_()
        errors.append("blocked off-site request")
        route.abort()

    def block_socket(socket):
        errors.append("blocked websocket")
        socket.close()

    def response_status(response):
        path = urlsplit(response.url).path
        if response.status >= 400 and (path, response.status) not in expected_statuses:
            errors.append(f"unexpected {response.status} on {response.request.resource_type}")

    def browser_error(event):
        react = re.search(r"Minified React error #([0-9]+)", event.error.message)
        name = event.error.name
        label = name if re.fullmatch("[a-zA-Z]{1,32}", name) else "error"
        errors.append("React #" + react[1] if react else "browser " + label)

    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.on("request", net.inspect_request)
    context.route("**/*", local_only)
    context.route_web_socket("**/*", block_socket)
    context.on("response", response_status)
    context.on("weberror", browser_error)

    page = context.new_page()

    def on_console(msg):
        if msg.type not in ("error", "warning"):
            return
        text = msg.text or ""
        if any(status == 503 for path, status in expected_statuses if path == "/api/21st/visual") and "503" in text and "Failed to load resource" in text:
            return
        low = text.lower()
        if msg.type == "warning" and any(
            k in low
            for k in (
                "permissions-policy header",
                "origin-keyed agent cluster",
                "webgl",
                "swiftshader",
                "software renderer",
            )
        ):
            return
        safe_tag = "react-warning" if ("react" in low or "unmounted" in low or "hydration" in low) else f"console-{msg.type}"
        console_issues.append(safe_tag)

    page.on("console", on_console)
    return context, page, net


def install_synthetic_visual_routes(page, synth, *, visual_handler=None):
    snapshot_body = json.dumps(SYNTHETIC_SNAPSHOTS)
    visual_body = json.dumps(synth["visual_index"])

    def handle_snapshot(route):
        parsed = urlsplit(route.request.url)
        if parsed.path == "/api/21st" and parsed.query == "grid=1":
            route.fulfill(
                status=200,
                content_type="application/json; charset=utf-8",
                headers={"cache-control": "no-store", "etag": '"synth-snap-v1"'},
                body=snapshot_body,
            )
            return
        route.fallback()

    def handle_visual(route):
        if visual_handler is not None:
            visual_handler(route, visual_body)
            return
        route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            headers={"cache-control": "no-store", "etag": '"synth-vis-v1"'},
            body=visual_body,
        )

    tile_map = {
        "/api/21st/21st-aaaaaaaaaaaaaaaaaaaa/tile/synth-red.webp": synth["pngs"]["red_a"],
        "/api/21st/21st-bbbbbbbbbbbbbbbbbbbb/tile/synth-blue.webp": synth["pngs"]["blue_b"],
        "/api/21st/21st-cccccccccccccccccccc/tile/synth-geo.webp": synth["pngs"]["geo_c"],
    }

    def handle_tile(route):
        path = urlsplit(route.request.url).path
        payload = tile_map.get(path)
        if payload is not None:
            route.fulfill(
                status=200,
                content_type="image/png",
                headers={"cache-control": "no-store"},
                body=payload,
            )
            return
        route.fallback()

    page.route("/api/21st?grid=1", handle_snapshot)
    page.route("/api/21st/visual", handle_visual)
    page.route("/api/21st/*/tile/*.webp", handle_tile)


def wait_settled(page):
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def get_url_stats(page) -> dict:
    return page.evaluate("() => window.__swanVisualAudit.urlStats()")


def get_card_ids(page, cards_selector: str) -> list[str]:
    return page.locator(cards_selector).evaluate_all("rows => rows.map(el => el.dataset.id)")


def pick_in_memory(page, name: str, mime: str, payload: bytes):
    page.locator('.sw-visual input[type="file"]').set_input_files(
        {"name": name, "mimeType": mime, "buffer": payload}
    )


def open_components(page, vb):
    with page.expect_response(vb.gallery_response(1)):
        vb.open_page(page, "/components")
    expect(page.locator(vb.CARDS).first).to_be_visible()
    expect(page.locator('.sw-visual input[type="file"]')).to_be_attached()


def scenario_1_rapid_switch_stale_last(page, vb, synth):
    """Scenario 1: Pick A, hold A decode, pick B (finishes first), then release late A (valid & invalid)."""
    open_components(page, vb)
    before = get_url_stats(page)
    assert before["activeCount"] == 0, before

    # 1a: Hold valid image A so B finishes before A.
    page.evaluate("() => window.__swanVisualAudit.holdNextDecodes(1)")
    pick_in_memory(page, SYNTHETIC_FILES["red_a"], "image/png", synth["pngs"]["red_a"])

    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates.length === 1")
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates[0].nativeDone === true")
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("正在分析图片…")
    expect(page.locator(".sw-visual button").first).to_have_attribute("aria-busy", "true")
    mid_a = get_url_stats(page)
    assert mid_a["created"] == before["created"] + 1 and mid_a["activeCount"] == 1, mid_a

    # Pick B while A is still awaiting decode.
    pick_in_memory(page, SYNTHETIC_FILES["blue_b"], "image/png", synth["pngs"]["blue_b"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["blue_b"])
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("找到 3 个相似组件")
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["blue_b"][0])
    ids_before_release = get_card_ids(page, vb.CARDS)
    assert ids_before_release == synth["expected_order"]["blue_b"], ids_before_release
    assert page.evaluate("() => window.__swanVisualAudit.captureThumbSrc('b')"), "missing thumbnail for B"
    mid_ab = get_url_stats(page)
    assert mid_ab["created"] == before["created"] + 2 and mid_ab["activeCount"] == 2, mid_ab

    # Release delayed valid image A now; B must stay intact and A's Object URL must be revoked.
    page.evaluate("() => window.__swanVisualAudit.releaseGate(0)")
    wait_settled(page)
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 1")

    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["blue_b"])
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("找到 3 个相似组件")
    expect(page.locator('.sw-visual-note[role="alert"]')).to_have_count(0)
    assert page.evaluate("() => window.__swanVisualAudit.sameThumbSrc('b')"), "thumbnail was overwritten by late A"
    ids_after_release = get_card_ids(page, vb.CARDS)
    assert ids_after_release == synth["expected_order"]["blue_b"], ids_after_release
    after_1a = get_url_stats(page)
    assert after_1a["created"] == before["created"] + 2 and after_1a["revokedKnown"] == before["revokedKnown"] + 1
    assert after_1a["activeCount"] == 1 and after_1a["duplicateRevokes"] == 0, after_1a

    # 1b: Hold a corrupt image so valid image C finishes first, then let late corrupt image reject.
    page.evaluate("() => window.__swanVisualAudit.holdNextDecodes(1)")
    pick_in_memory(page, SYNTHETIC_FILES["corrupt_slow"], "image/png", synth["invalids"]["corrupt_slow"])
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates.length === 2")
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates[1].nativeDone === true")

    pick_in_memory(page, SYNTHETIC_FILES["geo_c"], "image/png", synth["pngs"]["geo_c"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["geo_c"])
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["geo_c"][0])
    assert page.evaluate("() => window.__swanVisualAudit.captureThumbSrc('c')"), "missing thumbnail for C"

    page.evaluate("() => window.__swanVisualAudit.releaseGate(1)")
    wait_settled(page)
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 1")

    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["geo_c"])
    expect(page.locator('.sw-visual-note[role="alert"]')).to_have_count(0)
    assert page.evaluate("() => window.__swanVisualAudit.sameThumbSrc('c')"), "thumbnail C affected by late reject"
    assert get_card_ids(page, vb.CARDS) == synth["expected_order"]["geo_c"]

    # 1c: With C active, start switching to A (held in decode), click Clear before A finishes, then release A.
    page.evaluate("() => window.__swanVisualAudit.holdNextDecodes(1)")
    pick_in_memory(page, SYNTHETIC_FILES["red_a"], "image/png", synth["pngs"]["red_a"])
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates.length === 3")
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates[2].nativeDone === true")
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("正在分析图片…")

    page.locator(".sw-visual-clear").click()
    expect(page.locator(".sw-visual-clear")).to_have_count(0)
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("以图找相似")
    page.evaluate("() => window.__swanVisualAudit.releaseGate(2)")
    wait_settled(page)
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    expect(page.locator(".sw-visual-clear")).to_have_count(0)
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("以图找相似")

    after = get_url_stats(page)
    assert after["created"] == after["revokedKnown"] and after["activeCount"] == 0, after
    return {
        "order_b": ids_after_release,
        "order_c": synth["expected_order"]["geo_c"],
        "clear_during_switch_clean": True,
        "url_delta": {
            "created": after["created"] - before["created"],
            "revoked": after["revokedKnown"] - before["revokedKnown"],
            "active_end": after["activeCount"],
            "duplicates": after["duplicateRevokes"],
        },
    }


def scenario_2_leave_during_decode(page, vb, synth):
    """Scenario 2: Start decoding image A, navigate away from /components before decode completes."""
    open_components(page, vb)
    before = get_url_stats(page)
    assert before["activeCount"] == 0, before

    # 2a: Navigate away while decode is pending, then allow decode to finish after unmount.
    page.evaluate("() => window.__swanVisualAudit.holdNextDecodes(1)")
    pick_in_memory(page, SYNTHETIC_FILES["red_a"], "image/png", synth["pngs"]["red_a"])
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates.length === 1")
    page.wait_for_function("() => window.__swanVisualAudit.decodeStatus().gates[0].nativeDone === true")
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("正在分析图片…")
    mid = get_url_stats(page)
    assert mid["created"] == before["created"] + 1 and mid["activeCount"] == 1, mid

    # SPA navigation away from /components to home page via real navigation link.
    home_link = page.locator('header a[href="/"], nav a[href="/"]').first
    expect(home_link).to_be_visible()
    home_link.click()
    expect(page.locator(".home-hero h1")).to_be_visible()
    expect(page.locator(".sw-gallery")).to_have_count(0)

    # Release the pending decode after component unmount; URL must be revoked cleanly without warnings.
    page.evaluate("() => window.__swanVisualAudit.releaseGate(0)")
    wait_settled(page)
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    after_2a = get_url_stats(page)
    assert after_2a["created"] == before["created"] + 1 and after_2a["revokedKnown"] == before["revokedKnown"] + 1
    assert after_2a["activeCount"] == 0 and after_2a["duplicateRevokes"] == 0, after_2a

    # 2b: Also verify leaving /components after decode succeeded releases active picture URL on unmount.
    page.locator('header a[href="/components"], nav a[href="/components"]').first.click()
    expect(page.locator(vb.CARDS).first).to_be_visible()
    expect(page.locator('.sw-visual input[type="file"]')).to_be_attached()
    pick_in_memory(page, SYNTHETIC_FILES["blue_b"], "image/png", synth["pngs"]["blue_b"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["blue_b"])
    active_b = get_url_stats(page)
    assert active_b["activeCount"] == 1, active_b

    page.locator('header a[href="/"], nav a[href="/"]').first.click()
    expect(page.locator(".home-hero h1")).to_be_visible()
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    after_2b = get_url_stats(page)
    assert after_2b["created"] == after_2b["revokedKnown"] and after_2b["activeCount"] == 0, after_2b

    return {
        "url_delta": {
            "created": after_2b["created"] - before["created"],
            "revoked": after_2b["revokedKnown"] - before["revokedKnown"],
            "active_end": after_2b["activeCount"],
            "duplicates": after_2b["duplicateRevokes"],
        },
    }


def scenario_3_clear_and_reselect_same(page, vb, synth):
    """Scenario 3: Select image, clear (verify filter & sort restored), then reselect exact same file."""
    open_components(page, vb)
    before = get_url_stats(page)

    # Record baseline default filter & featured sort cards and sort radio label.
    sort_tab = page.locator('.sw-toolbar [role="radio"]').first
    expect(sort_tab).to_have_text("精选")
    baseline_ids = get_card_ids(page, vb.CARDS)
    assert len(baseline_ids) > 0

    # First selection of synthetic geo image C.
    pick_in_memory(page, SYNTHETIC_FILES["geo_c"], "image/png", synth["pngs"]["geo_c"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["geo_c"])
    expect(sort_tab).to_have_text("相似度")
    expect(page.locator(".sw-visual-note")).to_be_visible()
    expect(page.locator(".sw-visual-clear")).to_be_visible()
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["geo_c"][0])
    first_ids = get_card_ids(page, vb.CARDS)
    assert first_ids == synth["expected_order"]["geo_c"], first_ids
    after_first = get_url_stats(page)
    assert after_first["activeCount"] == 1, after_first

    # Clear image -> must restore original filter/sort and revoke temporary Object URL.
    page.locator(".sw-visual-clear").click()
    expect(page.locator(".sw-visual-clear")).to_have_count(0)
    expect(page.locator(".sw-visual-note")).to_have_count(0)
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("以图找相似")
    expect(sort_tab).to_have_text("精选")
    page.wait_for_function(
        "({selector, expected}) => JSON.stringify(Array.from(document.querySelectorAll(selector), el => el.dataset.id)) === JSON.stringify(expected)",
        arg={"selector": vb.CARDS, "expected": baseline_ids},
    )
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    after_clear = get_url_stats(page)
    assert after_clear["activeCount"] == 0, after_clear

    # Playwright dispatches change even for identical buffers. A native picker
    # requires the previous selection to have been reset before reselecting.
    file_input = page.locator('.sw-visual input[type="file"]')
    expect(file_input).to_have_value("")
    assert file_input.evaluate("input => input.files.length") == 0, "previous file still selected"
    pick_in_memory(page, SYNTHETIC_FILES["geo_c"], "image/png", synth["pngs"]["geo_c"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["geo_c"])
    expect(sort_tab).to_have_text("相似度")
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", first_ids[0])
    second_ids = get_card_ids(page, vb.CARDS)
    assert second_ids == first_ids, (second_ids, first_ids)
    after_second = get_url_stats(page)
    assert after_second["created"] == before["created"] + 2 and after_second["activeCount"] == 1, after_second

    # Clear again and also test preserving a compatible search filter (sort=popular) across pick & clear.
    page.locator(".sw-visual-clear").click()
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    after_second_clear = get_url_stats(page)

    def popular_gallery_response(response):
        url = urlsplit(response.url)
        query = parse_qs(url.query)
        return url.path == "/api/gallery" and query.get("sort") == ["popular"] and query.get("page") == ["1"]

    with page.expect_response(popular_gallery_response):
        vb.open_page(page, "/components?sort=popular")
    expect(page).to_have_url(re.compile(r"[?&]sort=popular(?:&|$)"))
    expect(page.locator(vb.CARDS).first).to_be_visible()
    popular_baseline = get_card_ids(page, vb.CARDS)

    # Note: full navigation reset window.__swanVisualAudit; capture fresh baseline for this load.
    pop_before = get_url_stats(page)
    pick_in_memory(page, SYNTHETIC_FILES["red_a"], "image/png", synth["pngs"]["red_a"])
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["red_a"])
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["red_a"][0])
    page.locator(".sw-visual-clear").click()
    expect(page).to_have_url(re.compile(r"[?&]sort=popular(?:&|$)"))
    page.wait_for_function(
        "({selector, expected}) => JSON.stringify(Array.from(document.querySelectorAll(selector), el => el.dataset.id)) === JSON.stringify(expected)",
        arg={"selector": vb.CARDS, "expected": popular_baseline},
    )
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    pop_after = get_url_stats(page)
    assert pop_after["created"] == pop_before["created"] + 1 and pop_after["activeCount"] == 0, pop_after

    return {
        "baseline_count": len(baseline_ids),
        "first_order": first_ids,
        "reselected_order": second_ids,
        "popular_restored": True,
        "url_delta_main": {
            "created": after_second_clear["created"] - before["created"],
            "revoked": after_second_clear["revokedKnown"] - before["revokedKnown"],
            "active_end": after_second_clear["activeCount"],
        },
        "url_delta_popular": {
            "created": pop_after["created"] - pop_before["created"],
            "revoked": pop_after["revokedKnown"] - pop_before["revokedKnown"],
            "active_end": pop_after["activeCount"],
        },
    }


def scenario_4_invalid_files(page, vb, synth):
    """Scenario 4: Corrupt PNG bytes, non-image file, empty file, plus recovery with valid image."""
    open_components(page, vb)
    before = get_url_stats(page)

    # 4a: Corrupt bytes claiming image/png -> creates Object URL, fails decode, revokes immediately, shows alert.
    pick_in_memory(page, SYNTHETIC_FILES["corrupt"], "image/png", synth["invalids"]["corrupt"])
    alert = page.locator('.sw-visual-note[role="alert"]')
    expect(alert).to_have_text("无法读取这张图片，请换一张试试")
    expect(page.locator(".sw-visual")).not_to_have_attribute("data-active", "true")
    expect(page.locator(".sw-visual-clear")).to_have_count(0)
    expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("以图找相似")
    after_corrupt = get_url_stats(page)
    assert after_corrupt["created"] == before["created"] + 1
    assert after_corrupt["revokedKnown"] == before["revokedKnown"] + 1
    assert after_corrupt["activeCount"] == 0 and after_corrupt["duplicateRevokes"] == 0, after_corrupt

    # 4b: Non-image MIME/extension -> rejected synchronously without creating Object URL.
    pick_in_memory(page, SYNTHETIC_FILES["text"], "text/plain", synth["invalids"]["text"])
    expect(alert).to_have_text("请选择 PNG、JPEG、WebP 或 GIF 图片")
    expect(page.locator(".sw-visual-clear")).to_have_count(0)
    after_text = get_url_stats(page)
    assert after_text["created"] == after_corrupt["created"] and after_text["activeCount"] == 0, after_text

    # 4c: 0-byte image/png -> rejected synchronously without creating Object URL.
    pick_in_memory(page, SYNTHETIC_FILES["empty"], "image/png", synth["invalids"]["empty"])
    expect(alert).to_have_text("无法读取这张图片，请换一张试试")
    after_empty = get_url_stats(page)
    assert after_empty["created"] == after_corrupt["created"] and after_empty["activeCount"] == 0, after_empty

    # 4d: Valid image after invalid files clears alert and works normally.
    pick_in_memory(page, SYNTHETIC_FILES["red_a"], "image/png", synth["pngs"]["red_a"])
    expect(alert).to_have_count(0)
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["red_a"])
    expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["red_a"][0])
    assert get_card_ids(page, vb.CARDS) == synth["expected_order"]["red_a"]

    # 4e: While valid image A is active, picking a corrupt file revokes corrupt URL, shows alert, keeps A intact.
    before_4e = get_url_stats(page)
    pick_in_memory(page, SYNTHETIC_FILES["corrupt"], "image/png", synth["invalids"]["corrupt"])
    expect(alert).to_have_text("无法读取这张图片，请换一张试试")
    expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["red_a"])
    after_4e = get_url_stats(page)
    assert after_4e["created"] == before_4e["created"] + 1
    assert after_4e["revokedKnown"] == before_4e["revokedKnown"] + 1
    assert after_4e["activeCount"] == 1, after_4e

    page.locator(".sw-visual-clear").click()
    page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
    after_all = get_url_stats(page)
    assert after_all["created"] == after_all["revokedKnown"] and after_all["activeCount"] == 0, after_all

    return {
        "corrupt_alert": "无法读取这张图片，请换一张试试",
        "unsupported_alert": "请选择 PNG、JPEG、WebP 或 GIF 图片",
        "empty_alert": "无法读取这张图片，请换一张试试",
        "corrupt_over_active_keeps_previous": True,
        "url_delta": {
            "corrupt_created": after_corrupt["created"] - before["created"],
            "corrupt_revoked": after_corrupt["revokedKnown"] - before["revokedKnown"],
            "non_image_created": after_text["created"] - after_corrupt["created"],
            "empty_created": after_empty["created"] - after_text["created"],
            "corrupt_over_active_created": after_4e["created"] - before_4e["created"],
            "corrupt_over_active_revoked": after_4e["revokedKnown"] - before_4e["revokedKnown"],
            "total_created": after_all["created"] - before["created"],
            "total_revoked": after_all["revokedKnown"] - before["revokedKnown"],
            "active_end": after_all["activeCount"],
        },
    }


def scenario_5_index_delay_and_retry(browser, origin, vb, synth, errors, console_issues):
    """Scenario 5: Controlled delayed visual index failure (503), verify pending & error UI, then retry to success."""
    context, page, net = create_audited_context(
        browser,
        origin,
        synth,
        errors,
        console_issues,
        expected_statuses={("/api/21st/visual", 503)},
    )
    attempts = {"count": 0}
    held_routes: list[tuple[int, object, str]] = []

    def controlled_visual(route, visual_body):
        attempts["count"] += 1
        held_routes.append((attempts["count"], route, visual_body))

    try:
        install_synthetic_visual_routes(page, synth, visual_handler=controlled_visual)
        open_components(page, vb)
        before = get_url_stats(page)

        # Pick image B; visual index request #1 is held in flight so we can observe real pending UI.
        pick_in_memory(page, SYNTHETIC_FILES["blue_b"], "image/png", synth["pngs"]["blue_b"])
        expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("title", SYNTHETIC_FILES["blue_b"])
        expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("正在匹配相似组件…")
        expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("aria-busy", "true")
        expect(page.locator(".sw-grid.sw-loading")).to_be_visible()
        assert len(held_routes) == 1, f"expected 1 held visual request, got {len(held_routes)}"

        # Fail attempt #1 with 503 -> error banner with Retry button appears, selected image remains active.
        _, first_route, _ = held_routes[0]
        first_route.fulfill(
            status=503,
            content_type="application/json; charset=utf-8",
            headers={"cache-control": "no-store"},
            body=json.dumps({"error": "synthetic visual index delayed failure"}),
        )
        status_alert = page.locator('.sw-search-status[role="alert"]').filter(has_text="相似度索引暂时无法加载")
        expect(status_alert).to_be_visible()
        expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("相似度索引暂时无法加载")
        retry_btn = status_alert.get_by_role("button", name="重试")
        expect(retry_btn).to_be_visible()
        assert get_url_stats(page)["activeCount"] == 1

        # Click real Retry button -> request #2 starts (pending again), then resolves with synthetic index.
        retry_btn.click()
        expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("正在匹配相似组件…")
        expect(page.locator(".sw-visual .sw-visual-change")).to_have_attribute("aria-busy", "true")
        assert len(held_routes) == 2, f"expected 2 held visual requests after retry, got {len(held_routes)}"

        _, second_route, visual_body = held_routes[1]
        second_route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            headers={"cache-control": "no-store", "etag": '"synth-vis-retry-v1"'},
            body=visual_body,
        )

        expect(status_alert).to_have_count(0)
        expect(page.locator(".sw-visual .sw-visual-label")).to_have_text("找到 3 个相似组件")
        expect(page.locator(vb.CARDS).first).to_have_attribute("data-id", synth["expected_order"]["blue_b"][0])
        ids_after_retry = get_card_ids(page, vb.CARDS)
        assert ids_after_retry == synth["expected_order"]["blue_b"], ids_after_retry

        # Clear and verify Object URL released.
        page.locator(".sw-visual-clear").click()
        page.wait_for_function("() => window.__swanVisualAudit.urlStats().activeCount === 0")
        after = get_url_stats(page)
        assert after["created"] == before["created"] + 1 and after["revokedKnown"] == before["revokedKnown"] + 1
        assert after["activeCount"] == 0 and after["duplicateRevokes"] == 0, after

        return {
            "attempts": attempts["count"],
            "order_after_retry": ids_after_retry,
            "url_delta": {
                "created": after["created"] - before["created"],
                "revoked": after["revokedKnown"] - before["revokedKnown"],
                "active_end": after["activeCount"],
                "duplicates": after["duplicateRevokes"],
            },
            "network_checked": net.total_checked,
            "network_leaks": list(net.leaks),
            "visual_requests": net.visual_requests,
        }
    finally:
        context.close()


def resolve_chromium_executable(playwright) -> str | None:
    """Use Playwright's default Chromium if present; otherwise fall back to an installed local ms-playwright revision."""
    default_path = Path(playwright.chromium.executable_path)
    if default_path.exists():
        return None
    roots: list[Path] = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        roots.append(Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    roots.append(Path.home() / ".cache" / "ms-playwright")
    roots.append(Path.home() / "Library" / "Caches" / "ms-playwright")

    candidates: list[tuple[int, Path]] = []
    patterns = (
        ("chromium-*", ("chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium")),
        ("chromium_headless_shell-*", ("chrome-headless-shell-win64/chrome-headless-shell.exe", "chrome-headless-shell-linux/chrome-headless-shell")),
    )
    for root in roots:
        if not root.exists():
            continue
        for glob_pat, rels in patterns:
            for folder in root.glob(glob_pat):
                match = re.search(r"-(\d+)$", folder.name)
                rev = int(match.group(1)) if match else 0
                for rel in rels:
                    exe = folder / rel
                    if exe.is_file():
                        candidates.append((rev, exe))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    return str(candidates[0][1])


def run_all(origin: str, vb):
    synth = build_synthetic_inputs()
    errors: list[str] = []
    console_issues: list[str] = []
    results = {}
    total_net_checked = 0
    total_net_leaks: list[str] = []

    with sync_playwright() as playwright:
        launch_kwargs = {
            "headless": True,
            "args": [
                "--disable-background-networking",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                "--proxy-server=http://blocked.invalid",
                f"--proxy-bypass-list=<-loopback>;{origin}",
            ],
        }
        fallback_exe = resolve_chromium_executable(playwright)
        if fallback_exe:
            launch_kwargs["executable_path"] = fallback_exe
        with playwright.chromium.launch(**launch_kwargs) as browser:
            chromium_version = browser.version
            print(f"ENV Chromium={chromium_version}")

            # Run scenarios 1-4 in clean isolated contexts so each scenario has an independent URL counter and cache.
            for label, fn in (
                ("scenario_1", scenario_1_rapid_switch_stale_last),
                ("scenario_2", scenario_2_leave_during_decode),
                ("scenario_3", scenario_3_clear_and_reselect_same),
                ("scenario_4", scenario_4_invalid_files),
            ):
                context, page, net = create_audited_context(browser, origin, synth, errors, console_issues)
                try:
                    install_synthetic_visual_routes(page, synth)
                    info = fn(page, vb, synth)
                    total_net_checked += net.total_checked
                    total_net_leaks.extend(net.leaks)
                    info["network_checked"] = net.total_checked
                    info["network_leaks"] = len(net.leaks)
                    results[label] = info
                    print(f"PASS {label} {json.dumps(info, ensure_ascii=False)}")
                finally:
                    context.close()

            # Scenario 5: Index delay -> 503 failure -> Retry -> sorted by selected image.
            info5 = scenario_5_index_delay_and_retry(browser, origin, vb, synth, errors, console_issues)
            total_net_checked += info5["network_checked"]
            total_net_leaks.extend(info5["network_leaks"])
            info5["network_leaks"] = len(info5["network_leaks"])
            results["scenario_5"] = info5
            print(f"PASS scenario_5 {json.dumps(info5, ensure_ascii=False)}")

    assert not total_net_leaks, f"Detected network privacy leaks: {total_net_leaks}"
    assert not errors, f"Browser/network errors: {errors}"
    assert not console_issues, f"Console warnings/errors: {console_issues}"

    total_urls_created = (
        results["scenario_1"]["url_delta"]["created"]
        + results["scenario_2"]["url_delta"]["created"]
        + results["scenario_3"]["url_delta_main"]["created"]
        + results["scenario_3"]["url_delta_popular"]["created"]
        + results["scenario_4"]["url_delta"]["total_created"]
        + results["scenario_5"]["url_delta"]["created"]
    )
    total_urls_revoked = (
        results["scenario_1"]["url_delta"]["revoked"]
        + results["scenario_2"]["url_delta"]["revoked"]
        + results["scenario_3"]["url_delta_main"]["revoked"]
        + results["scenario_3"]["url_delta_popular"]["revoked"]
        + results["scenario_4"]["url_delta"]["total_revoked"]
        + results["scenario_5"]["url_delta"]["revoked"]
    )
    assert total_urls_created == total_urls_revoked

    summary = {
        "chromium": chromium_version,
        "network_requests_audited": total_net_checked,
        "network_leaks": len(total_net_leaks),
        "object_urls_created": total_urls_created,
        "object_urls_revoked": total_urls_revoked,
        "object_urls_active_end": 0,
        "browser_errors": len(errors),
        "console_issues": len(console_issues),
    }
    print(f"SUMMARY {json.dumps(summary, ensure_ascii=False)}")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    verify_browser = load_verify_browser()
    with verify_browser.fixture() as base_origin:
        print("Started isolated site fixture")
        run_all(base_origin, verify_browser)
    print("PASS all image-selection verification scenarios and fixture shutdown")
