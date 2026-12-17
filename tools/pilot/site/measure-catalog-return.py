"""Measure /components return, first interaction, and first search input latencies.

Separates three conditions under identical local synthetic fixture data:
  1. cold_start       Fresh BrowserContext, empty HTTP cache, fresh JS runtime.
  2. js_session_return Same SPA session: /components -> / -> click "全部组件" -> /components.
  3. http_cache_hit / http_cache_miss
                      Same BrowserContext, fresh JS runtime (new tab): warm HTTP cache
                      vs CDP-cleared HTTP cache.

Supports both dual-commit alternating comparison (default baseline 53d074d vs
candidate b23c2ad, counterbalanced AB/BA across rounds) and single-worktree runs.
Does not modify business code or shared verification scripts, makes zero external
network requests, and never logs sensitive raw payloads.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_BASELINE_REF = "53d074d"
DEFAULT_CANDIDATE_REF = "b23c2ad"
CARDS_SELECTOR = ".sw-gallery .sw-body > .sw-grid > article[data-id]"
SEARCH_INPUT_SELECTOR = "[role=search] input"
HOME_ALL_COMPONENTS_SELECTOR = 'main a[href="/components"]'
HEADER_HOME_SELECTOR = 'header a[href="/"]'

ALLOWED_FIXTURE_ENV = set(
    "path pathext systemroot windir comspec home userprofile appdata localappdata "
    "temp tmp tmpdir gopath gomodcache gocache".split()
)

INIT_SCRIPT = """
if (globalThis.ServiceWorkerContainer) {
  Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
    value: async () => { throw new Error("Service workers disabled for local benchmark") }
  })
}
if (window === top) {
  window.__swanBench = {
    sessionId: Math.random().toString(36).slice(2),
    longTasks: [],
    resetLongTasks() { this.longTasks = [] },
  }
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__swanBench.longTasks.push({
          start: entry.startTime,
          duration: entry.duration,
        })
      }
    })
    observer.observe({ type: "longtask", buffered: true })
  } catch {}
}
"""


def run_git(repo: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(repo), *args],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return result.stdout.strip()


def short_commit(root: Path) -> str:
    try:
        return run_git(root, "rev-parse", "--short", "HEAD")
    except Exception:
        return root.name


def main_repo_root(start: Path) -> Path:
    common = run_git(start, "rev-parse", "--git-common-dir")
    common_path = Path(common)
    if not common_path.is_absolute():
        common_path = (start / common_path).resolve()
    return common_path.parent


def link_node_modules(source_repo: Path, target_root: Path) -> None:
    rel_paths = [
        Path("liquid-glass/node_modules"),
        Path("prototype/node_modules"),
        Path("backend/tools/fixture/node_modules"),
        Path("backend/services/compiler/node_modules"),
    ]
    for rel in rel_paths:
        src = source_repo / rel
        dst = target_root / rel
        if not src.exists() or dst.exists():
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":
            subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(dst), str(src)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
            os.symlink(src, dst, target_is_directory=True)


def build_frontend(root: Path) -> None:
    lg_dir = root / "liquid-glass"
    if (lg_dir / ".output" / "server" / "index.mjs").exists() or (
        lg_dir / ".output" / "public" / "index.html"
    ).exists():
        return
    cmd = ["corepack", "pnpm", "build"]
    subprocess.run(
        cmd,
        cwd=str(lg_dir),
        check=True,
        shell=(os.name == "nt"),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


@contextmanager
def temporary_worktree(source_repo: Path, ref: str):
    """Create a detached worktree under ASCII TEMP, link node_modules, build, and remove cleanly."""
    temp_base = Path(tempfile.gettempdir())
    worktree_dir = Path(tempfile.mkdtemp(prefix=f"swan-bench-{ref}-", dir=temp_base))
    # git worktree add requires an empty or non-existent directory
    worktree_dir.rmdir()
    try:
        run_git(source_repo, "worktree", "add", "--detach", str(worktree_dir), ref)
        link_node_modules(source_repo, worktree_dir)
        build_frontend(worktree_dir)
        yield worktree_dir
    finally:
        # Remove junctions first on Windows so git worktree remove never touches target node_modules
        for rel in (
            Path("liquid-glass/node_modules"),
            Path("prototype/node_modules"),
            Path("backend/tools/fixture/node_modules"),
            Path("backend/services/compiler/node_modules"),
        ):
            p = worktree_dir / rel
            if p.exists() or p.is_symlink():
                try:
                    if os.name == "nt":
                        os.rmdir(p)
                    else:
                        p.unlink()
                except OSError:
                    pass
        try:
            subprocess.run(
                ["git", "-C", str(source_repo), "worktree", "remove", "--force", str(worktree_dir)],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        finally:
            if worktree_dir.exists():
                shutil.rmtree(worktree_dir, ignore_errors=True)
            subprocess.run(
                ["git", "-C", str(source_repo), "worktree", "prune"],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )


@contextmanager
def start_fixture(root: Path):
    """Start the isolated local synthetic site from a given repo root."""
    child = subprocess.Popen(
        ["node", "backend/tools/fixture/run.mjs", "--site"],
        cwd=str(root),
        env={k: v for k, v in os.environ.items() if k.lower() in ALLOWED_FIXTURE_ENV},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    ready: Queue[str | None] = Queue()

    def read_output() -> None:
        assert child.stdout is not None
        for line in child.stdout:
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
            raise RuntimeError(f"Fixture in {root} did not report readiness within 180s") from None
        if not origin or child.poll() is not None:
            raise RuntimeError(f"Fixture in {root} failed to start")
        yield origin
    finally:
        try:
            if child.stdin:
                child.stdin.write(b"\n")
                child.stdin.close()
        except BrokenPipeError:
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
            raise RuntimeError(f"Fixture in {root} exited with status {status}")


@dataclass
class NetworkTracker:
    origin: str
    errors: list[str]
    gallery_page1_net: int = 0
    gallery_page1_cache: int = 0
    gallery_page1_durations: list[float] = field(default_factory=list)
    snapshot_net: int = 0
    snapshot_durations: list[float] = field(default_factory=list)
    community_net: int = 0
    community_durations: list[float] = field(default_factory=list)
    discover_net: int = 0
    assets_net: int = 0
    assets_cache: int = 0
    doc_net: int = 0
    doc_cache: int = 0
    _cached_ids: set[str] = field(default_factory=set)
    _req_starts: dict[str, float] = field(default_factory=dict)
    _req_urls: dict[str, str] = field(default_factory=dict)

    def reset(self) -> None:
        self.gallery_page1_net = 0
        self.gallery_page1_cache = 0
        self.gallery_page1_durations.clear()
        self.snapshot_net = 0
        self.snapshot_durations.clear()
        self.community_net = 0
        self.community_durations.clear()
        self.discover_net = 0
        self.assets_net = 0
        self.assets_cache = 0
        self.doc_net = 0
        self.doc_cache = 0
        self._cached_ids.clear()
        self._req_starts.clear()
        self._req_urls.clear()

    def attach(self, cdp) -> None:
        cdp.send("Network.enable")

        def on_request(params):
            req_id = params.get("requestId", "")
            url = params.get("request", {}).get("url", "")
            if url and not (
                url.startswith(self.origin + "/")
                or url.startswith("data:")
                or url.startswith("blob:")
            ):
                self.errors.append("blocked off-site request")
                return
            self._req_urls[req_id] = url
            self._req_starts[req_id] = time.perf_counter()

        def on_cached(params):
            req_id = params.get("requestId", "")
            if req_id:
                self._cached_ids.add(req_id)

        def on_response(params):
            req_id = params.get("requestId", "")
            resp = params.get("response", {})
            url = resp.get("url") or self._req_urls.get(req_id, "")
            status = int(resp.get("status", 0))
            if status >= 400:
                self.errors.append(f"unexpected http {status}")
            from_cache = bool(resp.get("fromDiskCache")) or (req_id in self._cached_ids)
            if not url.startswith(self.origin + "/"):
                return
            parsed = urlsplit(url)
            path = parsed.path
            qs = parse_qs(parsed.query)
            if path == "/api/gallery" and qs.get("page") == ["1"]:
                if from_cache:
                    self.gallery_page1_cache += 1
                else:
                    self.gallery_page1_net += 1
                    started = self._req_starts.get(req_id)
                    if started is not None:
                        self.gallery_page1_durations.append((time.perf_counter() - started) * 1000.0)
            elif path == "/api/21st":
                if not from_cache:
                    self.snapshot_net += 1
                    started = self._req_starts.get(req_id)
                    if started is not None:
                        self.snapshot_durations.append((time.perf_counter() - started) * 1000.0)
            elif path == "/api/community":
                if not from_cache:
                    self.community_net += 1
                    started = self._req_starts.get(req_id)
                    if started is not None:
                        self.community_durations.append((time.perf_counter() - started) * 1000.0)
            elif path == "/api/discover":
                if not from_cache:
                    self.discover_net += 1
            elif path.startswith("/assets/"):
                if from_cache:
                    self.assets_cache += 1
                else:
                    self.assets_net += 1
            elif path in ("/components", "/"):
                if from_cache:
                    self.doc_cache += 1
                else:
                    self.doc_net += 1

        cdp.on("Network.requestWillBeSent", on_request)
        cdp.on("Network.requestServedFromCache", on_cached)
        cdp.on("Network.responseReceived", on_response)


def create_context(browser, origin: str, width: int, errors: list[str]):
    mobile = width < 900
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="no-preference",
        viewport={"width": width, "height": 875},
        is_mobile=mobile,
        has_touch=mobile,
        color_scheme="dark" if mobile else "light",
    )
    context.set_default_timeout(20000)
    context.add_init_script(INIT_SCRIPT)

    def on_request(request):
        url = request.url
        if not (
            url.startswith(origin + "/")
            or url.startswith("data:")
            or url.startswith("blob:")
        ):
            errors.append("off-site request")

    def on_ws(_ws):
        errors.append("unexpected websocket")

    def on_weberror(event):
        msg = getattr(event.error, "message", "") or ""
        react = re.search(r"Minified React error #([0-9]+)", msg)
        name = getattr(event.error, "name", "error") or "error"
        label = name if re.fullmatch("[a-zA-Z]{1,32}", name) else "error"
        errors.append("React #" + react[1] if react else "browser " + label)

    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.on("request", on_request)
    context.on("websocket", on_ws)
    context.on("weberror", on_weberror)
    return context


def read_long_tasks(page) -> dict[str, float | int]:
    rows = page.evaluate(
        "() => new Promise(resolve => setTimeout(() => resolve(window.__swanBench ? window.__swanBench.longTasks.slice() : []), 0))"
    )
    durations = [float(r["duration"]) for r in rows]
    return {
        "count": len(durations),
        "max_ms": max(durations) if durations else 0.0,
        "tbt_ms": sum(max(0.0, d - 50.0) for d in durations),
    }


def reset_long_tasks(page) -> None:
    page.evaluate("() => window.__swanBench && window.__swanBench.resetLongTasks()")


def wait_initial_cards(page) -> float:
    """Wait for the first page of 24 cards including switch and tabs, then next paint."""
    expect(page.locator(CARDS_SELECTOR)).to_have_count(24)
    expect(page.locator('article[data-id="switch"]')).to_be_visible()
    expect(page.locator('article[data-id="tabs"]')).to_be_attached()
    return float(
        page.evaluate(
            "() => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())))"
        )
    )


def measure_first_interactive(page) -> float:
    """Measure clicking & focusing the search input until activeElement + suggestions open + next paint."""
    field = page.locator(SEARCH_INPUT_SELECTOR).first
    expect(field).to_be_visible()
    box = field.bounding_box()
    assert box is not None
    page.evaluate(
        """() => {
            const input = document.querySelector('[role=search] input')
            window.__focusMeasure = { start: 0, done: null }
            const finish = () => {
                if (window.__focusMeasure.done !== null) return
                const atFocus = performance.now()
                requestAnimationFrame(() => {
                    window.__focusMeasure.done = performance.now() - window.__focusMeasure.start
                    window.__focusMeasure.focusOnly = atFocus - window.__focusMeasure.start
                })
            }
            input.addEventListener('pointerdown', () => {
                window.__focusMeasure.start = performance.now()
            }, { once: true, capture: true })
            input.addEventListener('focus', finish, { once: true })
        }"""
    )
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(field).to_be_focused()
    page.wait_for_function("() => window.__focusMeasure && window.__focusMeasure.done !== null")
    return float(page.evaluate("() => window.__focusMeasure.done"))


def measure_tabs_input(page) -> dict[str, float]:
    """Type 'tabs' and measure input -> matched render (tabs present AND switch gone) & full settle."""
    field = page.locator(SEARCH_INPUT_SELECTOR).first
    expect(field).to_be_focused()
    page.evaluate(
        """() => {
            const input = document.querySelector('[role=search] input')
            const gridHost = document.querySelector('.sw-gallery .sw-body')
            const cardsSel = '.sw-gallery .sw-body > .sw-grid > article[data-id]'
            window.__searchMeasure = {
                inputAt: null,
                domMatchedAt: null,
                paintMatchedAt: null,
                settledAt: null,
                matchedCount: 0,
                settledCount: 0,
            }
            const check = () => {
                const m = window.__searchMeasure
                if (m.inputAt === null) return
                const hasTabs = !!document.querySelector(cardsSel + '[data-id="tabs"]')
                const hasSwitch = !!document.querySelector(cardsSel + '[data-id="switch"]')
                if (m.domMatchedAt === null && input.value === 'tabs' && hasTabs && !hasSwitch) {
                    m.domMatchedAt = performance.now()
                    m.matchedCount = document.querySelectorAll(cardsSel).length
                    requestAnimationFrame(() => {
                        m.paintMatchedAt = performance.now()
                    })
                }
                const statusEl = document.querySelector('.sw-current')
                const statusText = statusEl ? statusEl.textContent || '' : ''
                const incomplete = statusText.includes('…') || statusText.includes('部分') || statusText.includes('partial')
                const liveBusy = !!document.querySelector('.sw-gallery .sr-only[role="status"] span')
                if (m.domMatchedAt !== null && m.settledAt === null && !incomplete && !liveBusy && hasTabs && !hasSwitch) {
                    m.settledAt = performance.now()
                    m.settledCount = document.querySelectorAll(cardsSel).length
                }
            }
            input.addEventListener('input', () => {
                if (input.value === 'tabs' && window.__searchMeasure.inputAt === null) {
                    window.__searchMeasure.inputAt = performance.now()
                }
                check()
            }, { capture: true })
            const mo = new MutationObserver(check)
            mo.observe(gridHost, { childList: true, subtree: true, characterData: true, attributes: true })
            window.__searchObserver = mo
        }"""
    )
    field.fill("tabs")
    expect(field).to_have_value("tabs")
    expect(page.locator('article[data-id="tabs"]')).to_be_attached()
    expect(page.locator('article[data-id="switch"]')).to_have_count(0)
    page.wait_for_function(
        "() => window.__searchMeasure && window.__searchMeasure.paintMatchedAt !== null && window.__searchMeasure.settledAt !== null",
        timeout=20000,
    )
    data = page.evaluate(
        """() => {
            if (window.__searchObserver) window.__searchObserver.disconnect()
            const m = window.__searchMeasure
            return {
                input_to_match_dom_ms: m.domMatchedAt - m.inputAt,
                input_to_match_paint_ms: m.paintMatchedAt - m.inputAt,
                input_to_settled_ms: m.settledAt - m.inputAt,
                matched_count: m.matchedCount,
                settled_count: m.settledCount,
            }
        }"""
    )
    return data


def run_cold_start(browser, origin: str, width: int, errors: list[str]) -> dict:
    context = create_context(browser, origin, width, errors)
    try:
        page = context.new_page()
        cdp = context.new_cdp_session(page)
        net = NetworkTracker(origin, errors)
        net.attach(cdp)

        t0 = time.perf_counter()
        resp = page.goto("/components", wait_until="domcontentloaded")
        assert resp and resp.status == 200
        wait_initial_cards(page)
        cards_ready_ms = (time.perf_counter() - t0) * 1000.0
        load_lt = read_long_tasks(page)
        load_gallery_net = net.gallery_page1_net
        load_gallery_cache = net.gallery_page1_cache
        load_assets_net = net.assets_net
        load_assets_cache = net.assets_cache
        gallery_api_ms = net.gallery_page1_durations[0] if net.gallery_page1_durations else 0.0

        reset_long_tasks(page)
        interactive_ms = measure_first_interactive(page)
        search_metrics = measure_tabs_input(page)
        search_lt = read_long_tasks(page)

        return {
            "cards_ready_ms": cards_ready_ms,
            "gallery_api_ms": gallery_api_ms,
            "first_interactive_ms": interactive_ms,
            "input_to_match_dom_ms": search_metrics["input_to_match_dom_ms"],
            "input_to_match_paint_ms": search_metrics["input_to_match_paint_ms"],
            "input_to_settled_ms": search_metrics["input_to_settled_ms"],
            "gallery_page1_net": load_gallery_net,
            "gallery_page1_cache": load_gallery_cache,
            "snapshot_net": net.snapshot_net,
            "snapshot_api_ms": net.snapshot_durations[0] if net.snapshot_durations else 0.0,
            "community_net": net.community_net,
            "community_api_ms": net.community_durations[0] if net.community_durations else 0.0,
            "assets_net": load_assets_net,
            "assets_cache": load_assets_cache,
            "load_longtask_max_ms": load_lt["max_ms"],
            "load_longtask_count": load_lt["count"],
            "load_tbt_ms": load_lt["tbt_ms"],
            "search_longtask_max_ms": search_lt["max_ms"],
            "search_longtask_count": search_lt["count"],
            "search_tbt_ms": search_lt["tbt_ms"],
        }
    finally:
        context.close()


def run_js_session_return(browser, origin: str, width: int, errors: list[str]) -> dict:
    context = create_context(browser, origin, width, errors)
    try:
        page = context.new_page()
        cdp = context.new_cdp_session(page)
        net = NetworkTracker(origin, errors)
        net.attach(cdp)

        resp = page.goto("/components", wait_until="domcontentloaded")
        assert resp and resp.status == 200
        wait_initial_cards(page)
        session_before = page.evaluate("() => window.__swanBench.sessionId")
        # Allow initial page-1 cache & idle glass initialization to settle before leaving.
        page.wait_for_timeout(800)

        # Navigate to "/" inside the same SPA session via header brand link.
        page.locator(HEADER_HOME_SELECTOR).first.click()
        expect(page.locator(".home-hero h1")).to_be_visible()
        expect(page.locator('article[data-id="switch"]')).to_have_count(0)
        session_home = page.evaluate("() => window.__swanBench.sessionId")
        assert session_home == session_before, "SPA session reloaded unexpectedly when going home"

        all_link = page.locator(HOME_ALL_COMPONENTS_SELECTOR).filter(has_text="全部组件").first
        all_link.scroll_into_view_if_needed()
        expect(all_link).to_be_visible()

        # Reset counters right before clicking "全部组件"
        net.reset()
        reset_long_tasks(page)
        page.evaluate(
            """() => {
                const cardsSel = '.sw-gallery .sw-body > .sw-grid > article[data-id]'
                window.__returnMeasure = { clickAt: null, domAt: null, paintAt: null }
                const check = () => {
                    const m = window.__returnMeasure
                    if (m.clickAt === null || m.domAt !== null) return
                    const cards = document.querySelectorAll(cardsSel)
                    const hasSwitch = !!document.querySelector(cardsSel + '[data-id="switch"]')
                    if (cards.length === 24 && hasSwitch) {
                        m.domAt = performance.now()
                        requestAnimationFrame(() => {
                            m.paintAt = performance.now()
                        })
                    }
                }
                window.addEventListener('click', () => {
                    if (window.__returnMeasure.clickAt === null) {
                        window.__returnMeasure.clickAt = performance.now()
                    }
                }, { once: true, capture: true })
                const mo = new MutationObserver(check)
                mo.observe(document.body, { childList: true, subtree: true })
                window.__returnObserver = mo
            }"""
        )

        all_link.click()
        expect(page.locator(CARDS_SELECTOR)).to_have_count(24)
        expect(page.locator('article[data-id="switch"]')).to_be_visible()
        page.wait_for_function(
            "() => window.__returnMeasure && window.__returnMeasure.paintAt !== null",
            timeout=15000,
        )
        ret = page.evaluate(
            """() => {
                if (window.__returnObserver) window.__returnObserver.disconnect()
                const m = window.__returnMeasure
                return {
                    return_dom_ms: m.domAt - m.clickAt,
                    return_paint_ms: m.paintAt - m.clickAt,
                    sessionId: window.__swanBench.sessionId,
                }
            }"""
        )
        assert ret["sessionId"] == session_before, "SPA session reloaded unexpectedly on return"
        return_lt = read_long_tasks(page)
        return_gallery_net = net.gallery_page1_net
        return_gallery_cache = net.gallery_page1_cache

        reset_long_tasks(page)
        interactive_ms = measure_first_interactive(page)
        search_metrics = measure_tabs_input(page)
        search_lt = read_long_tasks(page)

        return {
            "return_dom_ms": float(ret["return_dom_ms"]),
            "return_paint_ms": float(ret["return_paint_ms"]),
            "first_interactive_ms": interactive_ms,
            "input_to_match_dom_ms": search_metrics["input_to_match_dom_ms"],
            "input_to_match_paint_ms": search_metrics["input_to_match_paint_ms"],
            "input_to_settled_ms": search_metrics["input_to_settled_ms"],
            "gallery_page1_net": return_gallery_net,
            "gallery_page1_cache": return_gallery_cache,
            "snapshot_net": net.snapshot_net,
            "snapshot_api_ms": net.snapshot_durations[0] if net.snapshot_durations else 0.0,
            "community_net": net.community_net,
            "community_api_ms": net.community_durations[0] if net.community_durations else 0.0,
            "return_longtask_max_ms": return_lt["max_ms"],
            "return_longtask_count": return_lt["count"],
            "return_tbt_ms": return_lt["tbt_ms"],
            "search_longtask_max_ms": search_lt["max_ms"],
            "search_longtask_count": search_lt["count"],
            "search_tbt_ms": search_lt["tbt_ms"],
        }
    finally:
        context.close()


def run_http_cache_pair(browser, origin: str, width: int, errors: list[str]) -> tuple[dict, dict]:
    """Measure warm HTTP cache vs cleared HTTP cache in the same BrowserContext with fresh JS runtimes."""
    context = create_context(browser, origin, width, errors)
    try:
        # Step 1: Prime HTTP cache in a disposable tab, then close it so JS state is completely gone.
        prime = context.new_page()
        resp = prime.goto("/components", wait_until="load")
        assert resp and resp.status == 200
        wait_initial_cards(prime)
        prime.close()

        def measure_new_tab(*, clear_cache: bool) -> dict:
            page = context.new_page()
            try:
                cdp = context.new_cdp_session(page)
                net = NetworkTracker(origin, errors)
                net.attach(cdp)
                if clear_cache:
                    cdp.send("Network.clearBrowserCache")

                t0 = time.perf_counter()
                r = page.goto("/components", wait_until="domcontentloaded")
                assert r and r.status == 200
                wait_initial_cards(page)
                cards_ready_ms = (time.perf_counter() - t0) * 1000.0
                load_lt = read_long_tasks(page)
                load_gallery_net = net.gallery_page1_net
                load_gallery_cache = net.gallery_page1_cache
                load_assets_net = net.assets_net
                load_assets_cache = net.assets_cache
                gallery_api_ms = net.gallery_page1_durations[0] if net.gallery_page1_durations else 0.0

                reset_long_tasks(page)
                interactive_ms = measure_first_interactive(page)
                search_metrics = measure_tabs_input(page)
                search_lt = read_long_tasks(page)

                return {
                    "cards_ready_ms": cards_ready_ms,
                    "gallery_api_ms": gallery_api_ms,
                    "first_interactive_ms": interactive_ms,
                    "input_to_match_dom_ms": search_metrics["input_to_match_dom_ms"],
                    "input_to_match_paint_ms": search_metrics["input_to_match_paint_ms"],
                    "input_to_settled_ms": search_metrics["input_to_settled_ms"],
                    "gallery_page1_net": load_gallery_net,
                    "gallery_page1_cache": load_gallery_cache,
                    "snapshot_net": net.snapshot_net,
                    "snapshot_api_ms": net.snapshot_durations[0] if net.snapshot_durations else 0.0,
                    "community_net": net.community_net,
                    "community_api_ms": net.community_durations[0] if net.community_durations else 0.0,
                    "assets_net": load_assets_net,
                    "assets_cache": load_assets_cache,
                    "load_longtask_max_ms": load_lt["max_ms"],
                    "load_longtask_count": load_lt["count"],
                    "load_tbt_ms": load_lt["tbt_ms"],
                    "search_longtask_max_ms": search_lt["max_ms"],
                    "search_longtask_count": search_lt["count"],
                    "search_tbt_ms": search_lt["tbt_ms"],
                }
            finally:
                page.close()

        hit = measure_new_tab(clear_cache=False)
        miss = measure_new_tab(clear_cache=True)
        return hit, miss
    finally:
        context.close()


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


def detect_outliers(values: list[float]) -> list[tuple[int, float]]:
    """Flag round indices (1-based) exceeding Q3 + 1.5 * IQR (Tukey fence)."""
    if len(values) < 4:
        return []
    q1 = percentile(values, 25)
    q3 = percentile(values, 75)
    iqr = q3 - q1
    fence = q3 + 1.5 * max(iqr, 1.0)
    return [(idx + 1, round(v, 2)) for idx, v in enumerate(values) if v > fence]


def summarize_series(values: list[float]) -> dict:
    return {
        "n": len(values),
        "p50": round(percentile(values, 50), 2),
        "p95": round(percentile(values, 95), 2),
        "min": round(min(values), 2) if values else 0.0,
        "max": round(max(values), 2) if values else 0.0,
        "mean": round(statistics.fmean(values), 2) if values else 0.0,
        "outliers": detect_outliers(values),
        "raw": [round(v, 2) for v in values],
    }


def summarize_condition(samples: list[dict], metric_keys: list[str], count_keys: list[str]) -> dict:
    out = {"samples": len(samples), "metrics": {}, "counts": {}}
    for k in metric_keys:
        out["metrics"][k] = summarize_series([float(s[k]) for s in samples])
    for k in count_keys:
        vals = [int(s[k]) for s in samples]
        out["counts"][k] = {
            "total": sum(vals),
            "min": min(vals) if vals else 0,
            "max": max(vals) if vals else 0,
            "per_round": vals,
        }
    return out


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
            ("chromium_headless_shell-*", "chrome-headless-shell-win64/chrome-headless-shell.exe" if os.name == "nt" else "chrome-headless-shell-linux64/chrome-headless-shell"),
        ):
            for entry in root.glob(pattern):
                m = re.search(r"-(\d+)$", entry.name)
                rev = int(m.group(1)) if m else 0
                exe = entry / rel
                if exe.exists():
                    candidates.append((rev, exe))
    if candidates:
        # Prefer full Chromium over headless shell at the same highest revision.
        candidates.sort(key=lambda item: (item[0], "headless" not in str(item[1])), reverse=True)
        return str(candidates[0][1])
    return None


def launch_browser(playwright, origins: list[str], executable_path: str | None = None):
    bypass = ";".join(["<-loopback>", *origins])
    exe = executable_path or find_chromium_executable(playwright)
    kwargs = {
        "headless": True,
        "args": [
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            "--proxy-server=http://blocked.invalid",
            f"--proxy-bypass-list={bypass}",
        ],
    }
    if exe:
        kwargs["executable_path"] = exe
    return playwright.chromium.launch(**kwargs)


def benchmark_targets(
    targets: list[tuple[str, Path]],
    viewports: list[int],
    warmup: int,
    rounds: int,
    executable_path: str | None = None,
) -> dict:
    cold_metrics = [
        "cards_ready_ms",
        "gallery_api_ms",
        "first_interactive_ms",
        "input_to_match_dom_ms",
        "input_to_match_paint_ms",
        "input_to_settled_ms",
        "snapshot_api_ms",
        "community_api_ms",
        "load_longtask_max_ms",
        "load_tbt_ms",
        "search_longtask_max_ms",
        "search_tbt_ms",
    ]
    cold_counts = [
        "gallery_page1_net",
        "gallery_page1_cache",
        "snapshot_net",
        "community_net",
        "assets_net",
        "assets_cache",
        "load_longtask_count",
        "search_longtask_count",
    ]
    return_metrics = [
        "return_dom_ms",
        "return_paint_ms",
        "first_interactive_ms",
        "input_to_match_dom_ms",
        "input_to_match_paint_ms",
        "input_to_settled_ms",
        "snapshot_api_ms",
        "community_api_ms",
        "return_longtask_max_ms",
        "return_tbt_ms",
        "search_longtask_max_ms",
        "search_tbt_ms",
    ]
    return_counts = [
        "gallery_page1_net",
        "gallery_page1_cache",
        "snapshot_net",
        "community_net",
        "return_longtask_count",
        "search_longtask_count",
    ]

    fixtures = []
    origins: dict[str, str] = {}
    commits: dict[str, str] = {}
    raw: dict[str, dict[str, dict[str, list[dict]]]] = {}
    errors: dict[str, list[str]] = {}

    for label, root in targets:
        commits[label] = short_commit(root)
        raw[label] = {
            str(w): {
                "cold_start": [],
                "js_session_return": [],
                "http_cache_hit": [],
                "http_cache_miss": [],
            }
            for w in viewports
        }
        errors[label] = []

    try:
        for label, root in targets:
            cm = start_fixture(root)
            origin = cm.__enter__()
            fixtures.append(cm)
            origins[label] = origin
            print(f"[fixture] ready: {label} ({commits[label]})", flush=True)

        with sync_playwright() as pw:
            with launch_browser(pw, list(origins.values()), executable_path=executable_path) as browser:
                browser_version = browser.version
                print(
                    f"[env] Chromium {browser_version} | Python {platform.python_version()} | "
                    f"warmup={warmup}, rounds={rounds}, viewports={viewports}",
                    flush=True,
                )
                for width in viewports:
                    total_iters = warmup + rounds
                    for step in range(total_iters):
                        is_warmup = step < warmup
                        round_no = (step + 1) if is_warmup else (step - warmup + 1)
                        phase_tag = f"warmup {round_no}/{warmup}" if is_warmup else f"round {round_no}/{rounds}"
                        # Counterbalance execution order across rounds (AB, BA, AB, BA...)
                        order = targets if (step % 2 == 0) else list(reversed(targets))
                        for label, _root in order:
                            origin = origins[label]
                            errs = errors[label]
                            cold = run_cold_start(browser, origin, width, errs)
                            js_ret = run_js_session_return(browser, origin, width, errs)
                            http_hit, http_miss = run_http_cache_pair(browser, origin, width, errs)
                            if not is_warmup:
                                bucket = raw[label][str(width)]
                                bucket["cold_start"].append(cold)
                                bucket["js_session_return"].append(js_ret)
                                bucket["http_cache_hit"].append(http_hit)
                                bucket["http_cache_miss"].append(http_miss)
                            print(
                                f"[{width}px {phase_tag}] {label}({commits[label]}): "
                                f"cold={cold['cards_ready_ms']:.1f}ms "
                                f"cold_tabs={cold['input_to_match_paint_ms']:.1f}ms "
                                f"ret={js_ret['return_paint_ms']:.1f}ms "
                                f"ret_tabs={js_ret['input_to_match_paint_ms']:.1f}ms "
                                f"http_hit={http_hit['cards_ready_ms']:.1f}ms "
                                f"http_miss={http_miss['cards_ready_ms']:.1f}ms",
                                flush=True,
                            )
    finally:
        for cm in reversed(fixtures):
            cm.__exit__(None, None, None)

    summary = {
        "env": {
            "os": platform.platform(),
            "machine": platform.machine(),
            "python": platform.python_version(),
            "chromium": browser_version,
            "warmup_rounds": warmup,
            "measured_rounds": rounds,
            "viewports": viewports,
            "alternation": "AB/BA counterbalanced per round" if len(targets) > 1 else "single target",
        },
        "targets": {label: {"commit": commits[label]} for label, _ in targets},
        "errors": {label: {"count": len(errs), "samples": errs[:20]} for label, errs in errors.items()},
        "results": {},
    }
    for label, _ in targets:
        summary["results"][label] = {}
        for width in viewports:
            b = raw[label][str(width)]
            summary["results"][label][str(width)] = {
                "cold_start": summarize_condition(b["cold_start"], cold_metrics, cold_counts),
                "js_session_return": summarize_condition(b["js_session_return"], return_metrics, return_counts),
                "http_cache_hit": summarize_condition(b["http_cache_hit"], cold_metrics, cold_counts),
                "http_cache_miss": summarize_condition(b["http_cache_miss"], cold_metrics, cold_counts),
            }
    return summary


def print_summary(summary: dict) -> None:
    print("\n================ SUMMARY ================")
    env = summary["env"]
    print(
        f"OS: {env['os']} | Chromium: {env['chromium']} | "
        f"Warmup: {env['warmup_rounds']} | Rounds: {env['measured_rounds']} | "
        f"Order: {env['alternation']}"
    )
    for label, meta in summary["targets"].items():
        err = summary["errors"][label]
        print(f"Target {label}: commit={meta['commit']}, errors={err['count']}")
    for width in env["viewports"]:
        w = str(width)
        print(f"\n--- Viewport {width}x875 ---")
        for cond, keys in (
            (
                "cold_start",
                [
                    "cards_ready_ms",
                    "gallery_api_ms",
                    "first_interactive_ms",
                    "input_to_match_dom_ms",
                    "input_to_match_paint_ms",
                    "input_to_settled_ms",
                    "snapshot_api_ms",
                    "community_api_ms",
                    "load_longtask_max_ms",
                    "search_longtask_max_ms",
                ],
            ),
            (
                "js_session_return",
                [
                    "return_dom_ms",
                    "return_paint_ms",
                    "first_interactive_ms",
                    "input_to_match_dom_ms",
                    "input_to_match_paint_ms",
                    "input_to_settled_ms",
                    "snapshot_api_ms",
                    "community_api_ms",
                    "return_longtask_max_ms",
                    "search_longtask_max_ms",
                ],
            ),
            (
                "http_cache_hit",
                [
                    "cards_ready_ms",
                    "gallery_api_ms",
                    "first_interactive_ms",
                    "input_to_match_dom_ms",
                    "input_to_match_paint_ms",
                    "input_to_settled_ms",
                    "snapshot_api_ms",
                    "community_api_ms",
                    "load_longtask_max_ms",
                    "search_longtask_max_ms",
                ],
            ),
            (
                "http_cache_miss",
                [
                    "cards_ready_ms",
                    "gallery_api_ms",
                    "first_interactive_ms",
                    "input_to_match_dom_ms",
                    "input_to_match_paint_ms",
                    "input_to_settled_ms",
                    "snapshot_api_ms",
                    "community_api_ms",
                    "load_longtask_max_ms",
                    "search_longtask_max_ms",
                ],
            ),
        ):
            print(f"  [{cond}]")
            for label in summary["targets"]:
                block = summary["results"][label][w][cond]
                c = block["counts"]
                m = block["metrics"]
                gal_net = c["gallery_page1_net"]["total"]
                gal_cache = c["gallery_page1_cache"]["total"]
                snap_net = c["snapshot_net"]["total"]
                comm_net = c["community_net"]["total"]
                assets_str = ""
                if "assets_net" in c:
                    assets_str = (
                        f" assets(net={c['assets_net']['total']},cache={c['assets_cache']['total']})"
                    )
                print(
                    f"    {label}({summary['targets'][label]['commit']}): "
                    f"n={block['samples']} gallery_p1(net={gal_net},cache={gal_cache}) "
                    f"snapshot_net={snap_net} community_net={comm_net}{assets_str}"
                )
                for k in keys:
                    s = m[k]
                    out_str = f" outliers={s['outliers']}" if s["outliers"] else ""
                    print(
                        f"      {k:26s} p50={s['p50']:7.2f}ms  p95={s['p95']:7.2f}ms  "
                        f"[{s['min']:.2f}..{s['max']:.2f}]{out_str}"
                    )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--single", action="store_true", help="Measure only a single worktree root.")
    parser.add_argument("--root", type=Path, help="Single worktree root (implies --single).")
    parser.add_argument("--baseline-root", type=Path, help="Pre-built baseline repository root.")
    parser.add_argument("--candidate-root", type=Path, help="Pre-built candidate repository root.")
    parser.add_argument("--baseline-label", default="baseline", help="Label for baseline target.")
    parser.add_argument("--candidate-label", default="candidate", help="Label for candidate target.")
    parser.add_argument(
        "--baseline-ref",
        default=DEFAULT_BASELINE_REF,
        help=f"Git ref for temporary baseline worktree (default: {DEFAULT_BASELINE_REF}).",
    )
    parser.add_argument(
        "--candidate-ref",
        default=DEFAULT_CANDIDATE_REF,
        help=f"Git ref for temporary candidate worktree (default: {DEFAULT_CANDIDATE_REF}).",
    )
    parser.add_argument("--rounds", type=int, default=12, help="Measured rounds per viewport (default: 12).")
    parser.add_argument("--warmup", type=int, default=2, help="Warmup rounds per viewport (default: 2).")
    parser.add_argument(
        "--viewports",
        default="390,1440",
        help="Comma-separated viewport widths (default: 390,1440).",
    )
    parser.add_argument("--json", type=Path, help="Optional path to write JSON summary report.")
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
    viewports = [int(v.strip()) for v in args.viewports.split(",") if v.strip()]
    if not viewports:
        raise SystemExit("--viewports must list at least one width")

    if args.single or args.root:
        target_root = (args.root or REPO_ROOT).resolve()
        targets = [(short_commit(target_root), target_root)]
        summary = benchmark_targets(targets, viewports, args.warmup, args.rounds, executable_path=args.executable_path)
    elif args.baseline_root or args.candidate_root:
        if not (args.baseline_root and args.candidate_root):
            raise SystemExit("Provide both --baseline-root and --candidate-root.")
        targets = [
            (args.baseline_label, args.baseline_root.resolve()),
            (args.candidate_label, args.candidate_root.resolve()),
        ]
        summary = benchmark_targets(targets, viewports, args.warmup, args.rounds, executable_path=args.executable_path)
    else:
        source_repo = main_repo_root(REPO_ROOT)
        with temporary_worktree(source_repo, args.baseline_ref) as base_dir, temporary_worktree(
            source_repo, args.candidate_ref
        ) as cand_dir:
            targets = [
                (args.baseline_label, base_dir),
                (args.candidate_label, cand_dir),
            ]
            summary = benchmark_targets(targets, viewports, args.warmup, args.rounds, executable_path=args.executable_path)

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
