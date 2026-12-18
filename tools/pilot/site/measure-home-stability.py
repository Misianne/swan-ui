"""Measure home page layout stability (CLS) and LCP across entry, return, and reload.

Focuses strictly on the home page ("/") lifecycle under an isolated local synthetic
fixture (zero off-site requests, no source modifications):
  1. cold_start     Fresh BrowserContext, empty HTTP cache, first render of "/".
  2. return_spa     Same SPA session: "/" -> slide to "/components" -> header link "/".
  3. return_goback  Same SPA session: "/" -> slide to "/components" -> browser go_back().
  4. reload_warm    Same BrowserContext with warm HTTP cache -> page.reload().
  5. reload_cold    Same BrowserContext after CDP Network.clearBrowserCache -> page.reload().

Runs counterbalanced AB/BA rounds at 390x844 and 1440x960 viewports comparing:
  - baseline: unmodified site build.
  - placeholder: non-interactive CSS placeholder strategy injected before first paint
    via document.adoptedStyleSheets (zero HTTP cache interference, zero DOM/interaction
    changes): metric-matched 'Cal Sans Fallback' @font-face (ascent-override: 100%,
    descent-override: 30%, line-gap-override: 0%, derived from Cal Sans UPM=1000
    hhea/OS/2 metrics) plus explicit aspect-ratio on .home-swan and min-height on
    .home-slide.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import platform
import re
import statistics
import subprocess
import sys
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


REPO_ROOT = Path(__file__).resolve().parents[3]
CARDS_SELECTOR = ".sw-gallery .sw-body > .sw-grid > article[data-id]"
HOME_SLIDER_SELECTOR = ".home-slide [role=slider]"
HEADER_HOME_SELECTOR = 'header a[href="/"]'
HOME_H1_SELECTOR = ".home-hero h1"

ALLOWED_FIXTURE_ENV = set(
    "path pathext systemroot windir comspec home userprofile appdata localappdata "
    "temp tmp tmpdir gopath gomodcache gocache".split()
)

# Non-interactive placeholder strategy:
# 1. Align fallback strut metrics with Cal Sans (UPM=1000, hhea/typo ascender=1000,
#    descender=-300, lineGap=0) to eliminate font-display: swap baseline shifts on h1.
# 2. Explicitly lock .home-swan 3:2 box ratio and .home-slide 96px track reserve.
PLACEHOLDER_CSS = """
@font-face {
  font-family: 'Cal Sans Fallback';
  src: local('Microsoft YaHei UI'), local('PingFang SC'), local('Segoe UI'), local('Arial');
  ascent-override: 100%;
  descent-override: 30%;
  line-gap-override: 0%;
}
html:is(:lang(zh), :lang(ja), :lang(ko)) {
  --font-display: 'Cal Sans', 'Cal Sans Fallback', 'Geist', var(--local-font);
}
:root {
  --font-display: 'Cal Sans', 'Cal Sans Fallback', 'Geist', ui-sans-serif, system-ui, sans-serif;
}
.home-swan {
  aspect-ratio: 3 / 2;
}
.home-slide {
  min-height: 96px;
}
""".strip()

INIT_OBSERVER_SCRIPT = r"""
if (globalThis.ServiceWorkerContainer) {
  Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
    value: async () => { throw new Error("Service workers disabled for local benchmark") }
  })
}
if (window === top) {
  const describeNode = (node) => {
    if (!node) return "unknown"
    if (node.nodeType === 3) {
      const snippet = (node.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24)
      return `Text(${JSON.stringify(snippet)}) in ${describeNode(node.parentElement)}`
    }
    if (node.nodeType !== 1) return String(node)
    const parts = []
    let cur = node
    while (cur && cur.nodeType === 1 && parts.length < 4) {
      let s = cur.tagName.toLowerCase()
      if (cur.id) s += "#" + cur.id
      if (typeof cur.className === "string" && cur.className.trim()) {
        s += "." + cur.className.trim().split(/\s+/).slice(0, 2).join(".")
      }
      parts.unshift(s)
      cur = cur.parentElement
    }
    return parts.join(" > ")
  }

  const classifyComponent = (node) => {
    const el = node && node.nodeType === 3 ? node.parentElement : node
    if (!el || el.nodeType !== 1) return "unknown"
    if (el.closest(".home-hero h1")) return "Home hero h1 (src/routes/{-$locale}/index.tsx)"
    if (el.closest(".home-swan")) return "SwanArtwork (src/site/swan/Artwork.tsx)"
    if (el.closest(".home-slide")) return "GlassSlideToConfirm (src/components/liquid-glass/glass-slide-to-confirm.tsx)"
    if (el.closest(".home-watch")) return "HomeFilm (src/site/home-film.tsx)"
    if (el.closest(".home-hero p")) return "Home hero subtitle (src/routes/{-$locale}/index.tsx)"
    if (el.closest(".home-edit-slot")) return "DeferredHomeEdit (src/routes/{-$locale}/index.tsx)"
    if (el.closest("header")) return "SiteHeader (src/site/header.tsx)"
    if (el.closest("footer")) return "SiteFooter (src/site/chrome.tsx)"
    return "Other (" + el.tagName.toLowerCase() + ")"
  }

  const round2 = (n) => Math.round(n * 100) / 100

  window.__homeBench = {
    sessionId: Math.random().toString(36).slice(2),
    shifts: [],
    lcps: [],
    reset() {
      this.shifts = []
    },
    computeCls(excludeRecentInput) {
      const list = excludeRecentInput
        ? this.shifts.filter((e) => !e.hadRecentInput)
        : this.shifts
      let total = 0
      let maxWin = 0
      let winVal = 0
      let winStart = -1
      let winPrev = -1
      for (const e of list) {
        total += e.value
        if (winStart < 0 || e.startTime - winPrev > 1000 || e.startTime - winStart > 5000) {
          winStart = e.startTime
          winVal = e.value
        } else {
          winVal += e.value
        }
        winPrev = e.startTime
        if (winVal > maxWin) maxWin = winVal
      }
      return { total, sessionWindow: maxWin, count: list.length }
    },
    heroGeometry() {
      const pick = (sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return {
          x: round2(r.x),
          y: round2(r.y),
          w: round2(r.width),
          h: round2(r.height),
        }
      }
      return {
        header: pick("header"),
        swan: pick(".home-swan"),
        h1: pick(".home-hero h1"),
        slide: pick(".home-slide"),
      }
    },
  }

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const sources = (entry.sources || []).map((s) => {
          const prev = s.previousRect
          const curr = s.currentRect
          let unionArea = 0
          if (prev && curr) {
            const x1 = Math.min(prev.x, curr.x)
            const y1 = Math.min(prev.y, curr.y)
            const x2 = Math.max(prev.x + prev.width, curr.x + curr.width)
            const y2 = Math.max(prev.y + prev.height, curr.y + curr.height)
            unionArea = Math.max(0, (x2 - x1) * (y2 - y1))
          }
          return {
            selector: describeNode(s.node),
            component: classifyComponent(s.node),
            dx: prev && curr ? round2(curr.x - prev.x) : 0,
            dy: prev && curr ? round2(curr.y - prev.y) : 0,
            dw: prev && curr ? round2(curr.width - prev.width) : 0,
            dh: prev && curr ? round2(curr.height - prev.height) : 0,
            area_px2: Math.round(unionArea),
          }
        })
        window.__homeBench.shifts.push({
          startTime: round2(entry.startTime),
          lastInputTime: round2(entry.lastInputTime || 0),
          value: entry.value,
          hadRecentInput: Boolean(entry.hadRecentInput),
          sources,
        })
      }
    }).observe({ type: "layout-shift", buffered: true })
  } catch {}

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const el = entry.element
        const r = el ? el.getBoundingClientRect() : null
        window.__homeBench.lcps.push({
          startTime: round2(entry.startTime),
          size: entry.size,
          url: entry.url || "",
          tag: el ? el.tagName.toLowerCase() : "",
          selector: describeNode(el),
          component: classifyComponent(el),
          rect: r ? { w: round2(r.width), h: round2(r.height), top: round2(r.top) } : null,
        })
      }
    }).observe({ type: "largest-contentful-paint", buffered: true })
  } catch {}
}
"""


def build_placeholder_init_script(css: str) -> str:
    return f"""
if (window === top) {{
  const css = {json.dumps(css)};
  try {{
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  }} catch {{}}
  const attach = () => {{
    if (document.getElementById("__swan-home-placeholder")) return
    const host = document.head || document.documentElement
    if (!host) return
    const style = document.createElement("style")
    style.id = "__swan-home-placeholder"
    style.textContent = css
    host.appendChild(style)
  }}
  attach()
  document.addEventListener("DOMContentLoaded", attach, {{ once: true }})
}}
"""


@contextmanager
def start_fixture(root: Path):
    """Start the isolated local synthetic site from a given repo root."""
    child = subprocess.Popen(
        ["node", "backend/tools/fixture/run.mjs", "--site"],
        cwd=str(root),
        env={k: v for k, v in os.environ.items() if k.lower() in ALLOWED_FIXTURE_ENV},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    ready: Queue[str | None] = Queue()
    failures: list[str] = []

    def read_output() -> None:
        assert child.stdout is not None
        for line in child.stdout:
            if re.fullmatch(rb"Fixture failed while [a-zA-Z -]+ \([a-zA-Z_0-9 -]+\)\.", line.strip()):
                failures.append(line.strip().decode("ascii"))
            match = re.fullmatch(
                rb"SWAN_SITE_URL=(http://127\.0\.0\.1:([1-9][0-9]{3,4}))",
                line.rstrip(b"\r\n"),
            )
            if match and 1024 <= int(match[2]) <= 65535:
                ready.put(match[1].decode("ascii"))
        ready.put(None)

    thread = Thread(target=read_output, daemon=True)
    thread.start()
    origin: str | None = None
    try:
        try:
            origin = ready.get(timeout=180)
        except Empty:
            raise RuntimeError("Local fixture did not report readiness within 180s") from None
        if not origin or child.poll() is not None:
            detail = failures[-1] if failures else "Check frontend build and fixture prerequisites."
            raise RuntimeError(f"Local fixture failed to start. {detail}")
        yield origin
    finally:
        try:
            if child.stdin:
                child.stdin.write(b"\n")
                child.stdin.close()
        except OSError:
            pass
        try:
            status = child.wait(timeout=90)
        except subprocess.TimeoutExpired:
            child.kill()
            status = child.wait(timeout=15)
        thread.join(timeout=5)
        if child.stdout:
            child.stdout.close()
        if status and origin:
            raise RuntimeError(f"Local fixture exited with status {status}")


@dataclass
class ResourceTracker:
    origin: str
    assets_net: int = 0
    assets_cache: int = 0
    fonts_net: int = 0
    fonts_cache: int = 0
    _cached_ids: set[str] = field(default_factory=set)
    _req_urls: dict[str, str] = field(default_factory=dict)

    def reset(self) -> None:
        self.assets_net = 0
        self.assets_cache = 0
        self.fonts_net = 0
        self.fonts_cache = 0
        self._cached_ids.clear()
        self._req_urls.clear()

    def attach(self, cdp) -> None:
        cdp.send("Network.enable")

        def on_request(params):
            req_id = params.get("requestId", "")
            url = params.get("request", {}).get("url", "")
            if req_id:
                self._req_urls[req_id] = url

        def on_cached(params):
            req_id = params.get("requestId", "")
            if req_id:
                self._cached_ids.add(req_id)

        def on_response(params):
            req_id = params.get("requestId", "")
            resp = params.get("response", {})
            url = resp.get("url") or self._req_urls.get(req_id, "")
            if not url.startswith(self.origin + "/"):
                return
            from_cache = bool(resp.get("fromDiskCache")) or (req_id in self._cached_ids)
            path = urlsplit(url).path
            if path.startswith("/fonts/"):
                if from_cache:
                    self.fonts_cache += 1
                else:
                    self.fonts_net += 1
            elif path.startswith("/assets/"):
                if from_cache:
                    self.assets_cache += 1
                else:
                    self.assets_net += 1

        cdp.on("Network.requestWillBeSent", on_request)
        cdp.on("Network.requestServedFromCache", on_cached)
        cdp.on("Network.responseReceived", on_response)


def find_chromium_executable(playwright) -> str | None:
    default_path = Path(playwright.chromium.executable_path)
    if default_path.exists():
        return None
    cache_roots = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        cache_roots.append(Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    if os.environ.get("LOCALAPPDATA"):
        cache_roots.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    cache_roots.append(Path.home() / ".cache" / "ms-playwright")
    candidates: list[tuple[int, Path]] = []
    for root in cache_roots:
        if not root.exists():
            continue
        for pattern, rel in (
            ("chromium-*", "chrome-win64/chrome.exe" if os.name == "nt" else "chrome-linux/chrome"),
            (
                "chromium_headless_shell-*",
                "chrome-headless-shell-win64/chrome-headless-shell.exe"
                if os.name == "nt"
                else "chrome-headless-shell-linux64/chrome-headless-shell",
            ),
        ):
            for entry in root.glob(pattern):
                m = re.search(r"-(\d+)$", entry.name)
                rev = int(m.group(1)) if m else 0
                exe = entry / rel
                if exe.exists():
                    candidates.append((rev, exe))
    if candidates:
        candidates.sort(key=lambda item: (item[0], "headless" not in str(item[1])), reverse=True)
        return str(candidates[0][1])
    return None


def launch_browser(playwright, origin: str, executable_path: str | None = None):
    exe = executable_path or find_chromium_executable(playwright)
    kwargs = {
        "headless": True,
        "args": [
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            "--proxy-server=http://blocked.invalid",
            f"--proxy-bypass-list=<-loopback>;{origin}",
        ],
    }
    if exe:
        kwargs["executable_path"] = exe
    return playwright.chromium.launch(**kwargs)


def create_context(browser, origin: str, width: int, height: int, errors: list[str], *, use_placeholder: bool):
    # Keep is_mobile=False even on 390x844 so Chromium does not inject a synthetic
    # initial lastInputTime during emulation, which would wrongly flag real font-swap
    # layout shifts as hadRecentInput=true. Keep has_touch=True on mobile widths.
    touch = width < 900
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="no-preference",
        viewport={"width": width, "height": height},
        is_mobile=False,
        has_touch=touch,
        color_scheme="light",
    )
    context.set_default_timeout(20000)
    context.add_init_script(INIT_OBSERVER_SCRIPT)
    if use_placeholder:
        context.add_init_script(build_placeholder_init_script(PLACEHOLDER_CSS))

    def on_request(request):
        url = request.url
        if not (url.startswith(origin + "/") or url.startswith("data:") or url.startswith("blob:")):
            errors.append("off-site request")

    def block_socket(_socket):
        errors.append("blocked websocket")

    def on_weberror(event):
        msg = getattr(event.error, "message", "") or ""
        react = re.search(r"Minified React error #([0-9]+)", msg)
        name = getattr(event.error, "name", "error") or "error"
        label = name if re.fullmatch("[a-zA-Z]{1,32}", name) else "error"
        errors.append("React #" + react[1] if react else "browser " + label)

    def on_response(response):
        if response.status >= 400:
            errors.append(f"unexpected http {response.status}")

    def on_failure(request):
        if request.url.startswith(origin + "/api/") and request.failure != "net::ERR_ABORTED":
            errors.append("failed API request")

    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.on("request", on_request)
    context.on("response", on_response)
    context.on("requestfailed", on_failure)
    context.route_web_socket("**/*", block_socket)
    context.on("weberror", on_weberror)
    return context


def collect_document_metrics(page, *, expect_lcp: bool, settle_ms: int) -> dict:
    if expect_lcp:
        page.wait_for_function("() => window.__homeBench && window.__homeBench.lcps.length > 0", timeout=8000)
    if settle_ms > 0:
        page.wait_for_timeout(settle_ms)
    return page.evaluate(
        """async () => {
            await document.fonts.ready
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            const b = window.__homeBench
            const cls = b.computeCls(true)
            const clsAll = b.computeCls(false)
            const lcp = b.lcps.length ? b.lcps[b.lcps.length - 1] : null
            return {
                sessionId: b.sessionId,
                cls: cls.sessionWindow,
                cls_total: cls.total,
                cls_all: clsAll.total,
                shift_count: cls.count,
                shift_all_count: clsAll.count,
                had_recent_input_count: clsAll.count - cls.count,
                shifts: b.shifts.filter((e) => !e.hadRecentInput),
                lcp,
                geometry: b.heroGeometry(),
            }
        }"""
    )


def max_geometry_delta(a: dict, b: dict) -> float:
    delta = 0.0
    for key in ("header", "swan", "h1", "slide"):
        ra, rb = a.get(key), b.get(key)
        if not ra or not rb:
            continue
        for field_name in ("x", "y", "w", "h"):
            delta = max(delta, abs(float(ra[field_name]) - float(rb[field_name])))
    return round(delta, 2)


def navigate_home_to_catalog(page) -> None:
    slider = page.locator(HOME_SLIDER_SELECTOR).first
    expect(slider).to_be_visible()
    slider.focus()
    slider.press("End")
    page.wait_for_url(re.compile(r"/components(?:\?|$)"), timeout=15000)
    expect(page.locator(CARDS_SELECTOR)).to_have_count(24, timeout=15000)
    expect(page.locator(CARDS_SELECTOR + '[data-id="switch"]')).to_be_visible()


def run_sequence(browser, origin: str, width: int, height: int, errors: list[str], *, use_placeholder: bool) -> dict:
    with create_context(browser, origin, width, height, errors, use_placeholder=use_placeholder) as ctx:
        page = ctx.new_page()
        page.bring_to_front()
        cdp = ctx.new_cdp_session(page)
        net = ResourceTracker(origin)
        net.attach(cdp)

        # 1. Cold start on "/" (empty HTTP cache, fresh BrowserContext)
        resp = page.goto("/", wait_until="load")
        assert resp and resp.status == 200 and resp.header_value("x-swan-handler") == "node"
        expect(page.locator('head meta[name="swan-site-demo"]')).to_have_attribute("content", "1")
        expect(page.locator(HOME_H1_SELECTOR)).to_contain_text("从一个按钮")
        cold_data = collect_document_metrics(page, expect_lcp=True, settle_ms=500)
        if net.assets_cache or net.fonts_cache:
            raise RuntimeError("cold_start unexpectedly served cached assets or fonts")
        if not (net.assets_net and net.fonts_net):
            raise RuntimeError("cold_start did not fetch expected network assets and fonts")
        session_id = cold_data["sessionId"]
        baseline_geom = cold_data["geometry"]
        cold_sample = {
            "cls": float(cold_data["cls"]),
            "cls_all": float(cold_data["cls_all"]),
            "shift_count": int(cold_data["shift_count"]),
            "had_recent_input_count": int(cold_data["had_recent_input_count"]),
            "shifts": cold_data["shifts"],
            "lcp_ms": float(cold_data["lcp"]["startTime"]),
            "lcp": cold_data["lcp"],
            "geometry": baseline_geom,
            "assets_net": net.assets_net,
            "assets_cache": net.assets_cache,
            "fonts_net": net.fonts_net,
            "fonts_cache": net.fonts_cache,
        }

        # 2a. "/" -> "/components" -> SPA return to "/" via header link
        navigate_home_to_catalog(page)
        # Wait >550ms so any prior navigation gesture is outside the 500ms input window.
        page.wait_for_timeout(600)
        page.evaluate(
            """() => {
                window.__homeBench.reset()
                window.__retTimer = { start: 0, paint: 0 }
                const check = () => {
                    const h1 = document.querySelector('.home-hero h1')
                    if (h1 && h1.getClientRects().length && location.pathname === '/') {
                        requestAnimationFrame(() => { window.__retTimer.paint = performance.now() })
                    } else {
                        requestAnimationFrame(check)
                    }
                }
                window.__startRetWatch = () => {
                    window.__retTimer.start = performance.now()
                    requestAnimationFrame(check)
                }
            }"""
        )
        page.evaluate("() => window.__startRetWatch()")
        page.locator(HEADER_HOME_SELECTOR).first.click()
        expect(page.locator(HOME_H1_SELECTOR)).to_be_visible()
        page.wait_for_function("() => window.__retTimer && window.__retTimer.paint > 0", timeout=10000)
        # Observe 1500ms after SPA return so delayed 1200ms Swan flight boot is covered.
        spa_data = collect_document_metrics(page, expect_lcp=False, settle_ms=1500)
        assert spa_data["sessionId"] == session_id, "SPA return reloaded document unexpectedly"
        spa_paint_ms = float(page.evaluate("() => window.__retTimer.paint - window.__retTimer.start"))
        spa_sample = {
            "cls": float(spa_data["cls"]),
            "cls_all": float(spa_data["cls_all"]),
            "shift_count": int(spa_data["shift_count"]),
            "had_recent_input_count": int(spa_data["had_recent_input_count"]),
            "shifts": spa_data["shifts"],
            "return_paint_ms": spa_paint_ms,
            "max_rect_delta_px": max_geometry_delta(baseline_geom, spa_data["geometry"]),
            "geometry": spa_data["geometry"],
        }

        # 2b. "/" -> "/components" -> browser go_back() to "/"
        navigate_home_to_catalog(page)
        page.wait_for_timeout(600)
        page.evaluate(
            """() => {
                window.__homeBench.reset()
                window.__retTimer = { start: performance.now(), paint: 0 }
                const check = () => {
                    const h1 = document.querySelector('.home-hero h1')
                    if (h1 && h1.getClientRects().length && location.pathname === '/') {
                        requestAnimationFrame(() => { window.__retTimer.paint = performance.now() })
                    } else {
                        requestAnimationFrame(check)
                    }
                }
                requestAnimationFrame(check)
            }"""
        )
        page.go_back()
        expect(page.locator(HOME_H1_SELECTOR)).to_be_visible()
        page.wait_for_function("() => window.__retTimer && window.__retTimer.paint > 0", timeout=10000)
        goback_data = collect_document_metrics(page, expect_lcp=False, settle_ms=1500)
        assert goback_data["sessionId"] == session_id, "go_back reloaded document unexpectedly"
        goback_paint_ms = float(page.evaluate("() => window.__retTimer.paint - window.__retTimer.start"))
        goback_sample = {
            "cls": float(goback_data["cls"]),
            "cls_all": float(goback_data["cls_all"]),
            "shift_count": int(goback_data["shift_count"]),
            "had_recent_input_count": int(goback_data["had_recent_input_count"]),
            "shifts": goback_data["shifts"],
            "return_paint_ms": goback_paint_ms,
            "max_rect_delta_px": max_geometry_delta(baseline_geom, goback_data["geometry"]),
            "geometry": goback_data["geometry"],
        }

        # 3a. Warm-cache reload (same BrowserContext, warm HTTP cache)
        net.reset()
        reload_resp = page.reload(wait_until="load")
        assert reload_resp and reload_resp.status == 200
        expect(page.locator(HOME_H1_SELECTOR)).to_contain_text("从一个按钮")
        warm_data = collect_document_metrics(page, expect_lcp=True, settle_ms=500)
        if not (net.assets_cache or net.fonts_cache):
            raise RuntimeError("reload_warm observed zero cached static assets/fonts")
        warm_sample = {
            "cls": float(warm_data["cls"]),
            "cls_all": float(warm_data["cls_all"]),
            "shift_count": int(warm_data["shift_count"]),
            "had_recent_input_count": int(warm_data["had_recent_input_count"]),
            "shifts": warm_data["shifts"],
            "lcp_ms": float(warm_data["lcp"]["startTime"]),
            "lcp": warm_data["lcp"],
            "max_rect_delta_px": max_geometry_delta(baseline_geom, warm_data["geometry"]),
            "geometry": warm_data["geometry"],
            "assets_net": net.assets_net,
            "assets_cache": net.assets_cache,
            "fonts_net": net.fonts_net,
            "fonts_cache": net.fonts_cache,
        }

        # 3b. Cold-cache reload (same BrowserContext, CDP cleared HTTP cache)
        cdp.send("Network.clearBrowserCache")
        net.reset()
        cold_reload_resp = page.reload(wait_until="load")
        assert cold_reload_resp and cold_reload_resp.status == 200
        expect(page.locator(HOME_H1_SELECTOR)).to_contain_text("从一个按钮")
        cold_reload_data = collect_document_metrics(page, expect_lcp=True, settle_ms=500)
        if net.assets_cache or net.fonts_cache:
            raise RuntimeError("reload_cold unexpectedly served cached assets or fonts")
        cold_reload_sample = {
            "cls": float(cold_reload_data["cls"]),
            "cls_all": float(cold_reload_data["cls_all"]),
            "shift_count": int(cold_reload_data["shift_count"]),
            "had_recent_input_count": int(cold_reload_data["had_recent_input_count"]),
            "shifts": cold_reload_data["shifts"],
            "lcp_ms": float(cold_reload_data["lcp"]["startTime"]),
            "lcp": cold_reload_data["lcp"],
            "max_rect_delta_px": max_geometry_delta(baseline_geom, cold_reload_data["geometry"]),
            "geometry": cold_reload_data["geometry"],
            "assets_net": net.assets_net,
            "assets_cache": net.assets_cache,
            "fonts_net": net.fonts_net,
            "fonts_cache": net.fonts_cache,
        }

        return {
            "cold_start": cold_sample,
            "return_spa": spa_sample,
            "return_goback": goback_sample,
            "reload_warm": warm_sample,
            "reload_cold": cold_reload_sample,
        }


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    rank = (p / 100.0) * (len(ordered) - 1)
    lo = math.floor(rank)
    hi = math.ceil(rank)
    if lo == hi:
        return ordered[lo]
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (rank - lo)


def summarize_series(values: list[float], *, digits: int = 2) -> dict:
    return {
        "n": len(values),
        "p50": round(percentile(values, 50), digits),
        "p95": round(percentile(values, 95), digits),
        "min": round(min(values), digits) if values else 0.0,
        "max": round(max(values), digits) if values else 0.0,
        "mean": round(statistics.fmean(values), digits) if values else 0.0,
        "raw": [round(v, digits) for v in values],
    }


def summarize_scenario(samples: list[dict], *, has_lcp: bool) -> dict:
    source_counter: Counter[tuple[str, str, float, float, int]] = Counter()
    for s in samples:
        for entry in s.get("shifts", []):
            for src in entry.get("sources", []):
                key = (
                    src["component"],
                    src["selector"],
                    float(src["dx"]),
                    float(src["dy"]),
                    int(src["area_px2"]),
                )
                source_counter[key] += 1
    top_sources = [
        {
            "component": comp,
            "selector": sel,
            "dx": dx,
            "dy": dy,
            "area_px2": area,
            "occurrences": count,
        }
        for (comp, sel, dx, dy, area), count in source_counter.most_common(6)
    ]

    out: dict = {
        "samples": len(samples),
        "cls": summarize_series([float(s["cls"]) for s in samples], digits=6),
        "cls_all": summarize_series([float(s["cls_all"]) for s in samples], digits=6),
        "nonzero_cls_rounds": sum(1 for s in samples if float(s["cls"]) > 0),
        "had_recent_input_entries": sum(int(s["had_recent_input_count"]) for s in samples),
        "top_shift_sources": top_sources,
    }
    if has_lcp:
        out["lcp_ms"] = summarize_series([float(s["lcp_ms"]) for s in samples], digits=2)
        lcp_elements = Counter(
            (s["lcp"]["component"], s["lcp"]["tag"], s["lcp"]["selector"], int(s["lcp"]["size"]))
            for s in samples
            if s.get("lcp")
        )
        out["lcp_elements"] = [
            {"component": comp, "tag": tag, "selector": sel, "size_px2": size, "count": cnt}
            for (comp, tag, sel, size), cnt in lcp_elements.most_common(5)
        ]
        out["cache"] = {
            "assets_net_total": sum(int(s["assets_net"]) for s in samples),
            "assets_cache_total": sum(int(s["assets_cache"]) for s in samples),
            "fonts_net_total": sum(int(s["fonts_net"]) for s in samples),
            "fonts_cache_total": sum(int(s["fonts_cache"]) for s in samples),
        }
    else:
        out["return_paint_ms"] = summarize_series([float(s["return_paint_ms"]) for s in samples], digits=2)
    if "max_rect_delta_px" in samples[0]:
        out["max_rect_delta_px"] = summarize_series([float(s["max_rect_delta_px"]) for s in samples], digits=2)
    out["sample_geometry"] = samples[0]["geometry"]
    return out


def parse_viewports(raw: str) -> list[tuple[int, int]]:
    items: list[tuple[int, int]] = []
    for part in raw.split(","):
        text = part.strip().lower()
        if not text:
            continue
        m = re.fullmatch(r"(\d+)x(\d+)", text)
        if not m:
            raise SystemExit(f"Invalid viewport '{part}', expected WxH (e.g. 390x844)")
        w, h = int(m[1]), int(m[2])
        if w <= 0 or h <= 0:
            raise SystemExit(f"Viewport dimensions must be positive: '{part}'")
        items.append((w, h))
    if not items or len(set(items)) != len(items):
        raise SystemExit("--viewports must list distinct positive WxH pairs")
    return items


def run_benchmark(viewports: list[tuple[int, int]], warmup: int, rounds: int, executable_path: str | None) -> dict:
    public = REPO_ROOT / "liquid-glass" / ".output" / "public"
    if not (REPO_ROOT / "backend/tools/fixture/run.mjs").is_file() or not (public / "index.html").is_file():
        raise SystemExit("Pre-built liquid-glass/.output/public/index.html and local fixture are required.")
    index_sha256 = hashlib.sha256((public / "index.html").read_bytes()).hexdigest()
    git_sha = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=str(REPO_ROOT), text=True).strip()

    variants = [("baseline", False), ("placeholder", True)]
    scenarios = ("cold_start", "return_spa", "return_goback", "reload_warm", "reload_cold")
    raw: dict[str, dict[str, dict[str, list[dict]]]] = {
        label: {f"{w}x{h}": {sc: [] for sc in scenarios} for w, h in viewports}
        for label, _ in variants
    }
    errors: dict[str, list[str]] = {label: [] for label, _ in variants}

    with start_fixture(REPO_ROOT) as origin, sync_playwright() as pw:
        browser = launch_browser(pw, origin, executable_path)
        try:
            browser_version = browser.version
            print(
                f"[env] git={git_sha} | index.html={index_sha256[:12]} | Chromium={browser_version} | "
                f"Python={platform.python_version()} | warmup={warmup} | rounds={rounds} | "
                f"viewports={[f'{w}x{h}' for w, h in viewports]} | order=AB/BA"
            )
            for w, h in viewports:
                vp_key = f"{w}x{h}"
                total_steps = warmup + rounds
                for step in range(total_steps):
                    is_warmup = step < warmup
                    idx = (step + 1) if is_warmup else (step - warmup + 1)
                    tag = f"warmup {idx}/{warmup}" if is_warmup else f"round {idx}/{rounds}"
                    order = variants if (step % 2 == 0) else list(reversed(variants))
                    for label, use_ph in order:
                        seq = run_sequence(browser, origin, w, h, errors[label], use_placeholder=use_ph)
                        if not is_warmup:
                            for sc in scenarios:
                                raw[label][vp_key][sc].append(seq[sc])
                        print(
                            f"[{vp_key} {tag}] {label:11s}: "
                            f"cold(CLS={seq['cold_start']['cls']:.6f}, LCP={seq['cold_start']['lcp_ms']:.1f}ms) "
                            f"spa(CLS={seq['return_spa']['cls']:.6f}, paint={seq['return_spa']['return_paint_ms']:.1f}ms) "
                            f"back(CLS={seq['return_goback']['cls']:.6f}, paint={seq['return_goback']['return_paint_ms']:.1f}ms) "
                            f"warm(CLS={seq['reload_warm']['cls']:.6f}, LCP={seq['reload_warm']['lcp_ms']:.1f}ms) "
                            f"coldR(CLS={seq['reload_cold']['cls']:.6f}, LCP={seq['reload_cold']['lcp_ms']:.1f}ms)"
                        )
        finally:
            browser.close()

    summary: dict = {
        "env": {
            "git_sha": git_sha,
            "index_html_sha256": index_sha256,
            "os": platform.platform(),
            "machine": platform.machine(),
            "python": platform.python_version(),
            "chromium": browser_version,
            "warmup_rounds": warmup,
            "measured_rounds": rounds,
            "viewports": [f"{w}x{h}" for w, h in viewports],
            "alternation": "AB/BA counterbalanced per round",
            "strategy": "metric_box_placeholder (Cal Sans Fallback ascent=100%/descent=30%/gap=0% + .home-swan 3:2 + .home-slide min-height:96px)",
        },
        "errors": {label: {"count": len(errs), "samples": errs[:20]} for label, errs in errors.items()},
        "results": {},
    }
    for label, _ in variants:
        summary["results"][label] = {}
        for w, h in viewports:
            vp_key = f"{w}x{h}"
            summary["results"][label][vp_key] = {
                "cold_start": summarize_scenario(raw[label][vp_key]["cold_start"], has_lcp=True),
                "return_spa": summarize_scenario(raw[label][vp_key]["return_spa"], has_lcp=False),
                "return_goback": summarize_scenario(raw[label][vp_key]["return_goback"], has_lcp=False),
                "reload_warm": summarize_scenario(raw[label][vp_key]["reload_warm"], has_lcp=True),
                "reload_cold": summarize_scenario(raw[label][vp_key]["reload_cold"], has_lcp=True),
            }
    return summary


def print_summary(summary: dict) -> None:
    env = summary["env"]
    print("\n================ HOME STABILITY SUMMARY ================")
    print(
        f"Commit: {env['git_sha']} | index.html SHA-256: {env['index_html_sha256']}\n"
        f"OS: {env['os']} | Chromium: {env['chromium']} | Python: {env['python']}\n"
        f"Warmup: {env['warmup_rounds']} | Measured rounds: {env['measured_rounds']} | Order: {env['alternation']}\n"
        f"Candidate strategy: {env['strategy']}"
    )
    for label, err in summary["errors"].items():
        print(f"Errors [{label}]: {err['count']} {err['samples'] if err['samples'] else ''}")

    for vp in env["viewports"]:
        print(f"\n--- Viewport {vp} ---")
        for sc in ("cold_start", "return_spa", "return_goback", "reload_warm", "reload_cold"):
            print(f"  [{sc}]")
            for label in ("baseline", "placeholder"):
                b = summary["results"][label][vp][sc]
                cls = b["cls"]
                parts = [
                    f"CLS(!input) p50={cls['p50']:.6f} p95={cls['p95']:.6f} [{cls['min']:.6f}..{cls['max']:.6f}] "
                    f"(nonzero={b['nonzero_cls_rounds']}/{b['samples']}, recentInputEntries={b['had_recent_input_entries']})"
                ]
                if "lcp_ms" in b:
                    lcp = b["lcp_ms"]
                    c = b["cache"]
                    parts.append(
                        f"LCP p50={lcp['p50']:.1f}ms p95={lcp['p95']:.1f}ms [{lcp['min']:.1f}..{lcp['max']:.1f}] "
                        f"assets(net={c['assets_net_total']},cache={c['assets_cache_total']}) "
                        f"fonts(net={c['fonts_net_total']},cache={c['fonts_cache_total']})"
                    )
                if "return_paint_ms" in b:
                    rp = b["return_paint_ms"]
                    parts.append(f"return_paint p50={rp['p50']:.1f}ms p95={rp['p95']:.1f}ms")
                if "max_rect_delta_px" in b:
                    rd = b["max_rect_delta_px"]
                    parts.append(f"rect_delta_max p50={rd['p50']:.2f}px p95={rd['p95']:.2f}px")
                print(f"    {label:11s}: " + " | ".join(parts))
                if b["top_shift_sources"]:
                    for src in b["top_shift_sources"]:
                        print(
                            f"      shift-source ({src['occurrences']}x): {src['component']} | "
                            f"{src['selector']} | dx={src['dx']}px dy={src['dy']}px area={src['area_px2']}px^2"
                        )
                if b.get("lcp_elements"):
                    for el in b["lcp_elements"]:
                        print(
                            f"      lcp-element  ({el['count']}x): {el['component']} | "
                            f"<{el['tag']}> {el['selector']} | size={el['size_px2']}px^2"
                        )
        base_g = summary["results"]["baseline"][vp]["cold_start"]["sample_geometry"]
        ph_g = summary["results"]["placeholder"][vp]["cold_start"]["sample_geometry"]
        print(f"  [visual-geometry-cost {vp}] baseline={base_g} vs placeholder={ph_g} | max_delta={max_geometry_delta(base_g, ph_g)}px")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rounds", type=int, default=10, help="Measured rounds per viewport and variant (default: 10).")
    parser.add_argument("--warmup", type=int, default=2, help="Warmup rounds per viewport and variant (default: 2).")
    parser.add_argument("--viewports", default="390x844,1440x960", help="Comma-separated WxH viewports (default: 390x844,1440x960).")
    parser.add_argument("--json", type=Path, help="Optional output path for JSON summary.")
    parser.add_argument("--executable-path", default=None, help="Optional Chromium executable path override.")
    return parser.parse_args()


def main() -> int:
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    args = parse_args()
    if args.rounds < 1:
        raise SystemExit("--rounds must be >= 1")
    if args.warmup < 0:
        raise SystemExit("--warmup must be >= 0")
    viewports = parse_viewports(args.viewports)
    summary = run_benchmark(viewports, args.warmup, args.rounds, args.executable_path)
    print_summary(summary)
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nWrote JSON summary to {args.json}")
    total_errors = sum(v["count"] for v in summary["errors"].values())
    if total_errors:
        print(f"ERROR: encountered {total_errors} browser/network errors", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
