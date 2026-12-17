"""Verify theme turn sweep first load, rapid reverse clicks, navigation interruption, and motion fallbacks."""
import argparse
import json
import math
import platform
import re
import runpy
import statistics
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

site = runpy.run_path(str(Path(__file__).with_name("verify-browser.py")))

THEME_KEY = "liquid-glass-theme"
THEME_BUTTON = "header button[aria-pressed]"
ROUTES = [
    ("/", "/components"),
    ("/components", "/docs/ai"),
    ("/docs/installation", "/components"),
]
ENVS = ("normal", "reduced", "no-vt")
SWEEP_CHUNK_RE = re.compile(r"/assets/glass-sweep-(?!basic\b)[^/]+\.js$")
THEME_CHUNK_RE = re.compile(r"/assets/theme-[^/]+\.js$")
SWEEP_IMPORT_RE = re.compile(r"(=>\s*[a-zA-Z_$][\w$]*\(\s*\(\)\s*=>\s*import\([^)]*glass-sweep-[^)]+\)\.then\([^)]+\),[^)]+\))")

NO_VT_INIT = """if (window === top) {
    try { delete Document.prototype.startViewTransition } catch {}
    Object.defineProperty(Document.prototype, 'startViewTransition', {
        configurable: true,
        writable: true,
        value: undefined,
    })
}"""

PROBE_INIT = """if (window === top) {
    const lum = (css) => {
        const m = String(css || '').match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/)
        if (!m) return null
        if (m[4] !== undefined && parseFloat(m[4]) === 0) return null
        const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => {
            const x = v / 255
            return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const readBg = () => {
        const htmlBg = getComputedStyle(document.documentElement).backgroundColor
        const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : ''
        const lBody = lum(bodyBg)
        const lHtml = lum(htmlBg)
        return { htmlBg, bodyBg, lum: lBody ?? lHtml }
    }
    window.__themeProbe = {
        // Each navigation gets a fresh probe, including reloads.
        active: true,
        sampledFrames: 0,
        t0: null,
        target: null,
        clicks: [],
        themeEvents: [],
        sweepStarted: false,
        sweepSeenAt: null,
        firstFeedbackAt: null,
        firstFeedbackKind: null,
        themeReadableAt: null,
        animDoneAt: null,
        whiteFlashes: [],
        rafId: 0,
        arm(target) {
            this.active = true
            this.t0 = null
            this.target = target
            this.clicks = []
            this.themeEvents = []
            this.sweepStarted = false
            this.sweepSeenAt = null
            this.firstFeedbackAt = null
            this.firstFeedbackKind = null
            this.themeReadableAt = null
            this.animDoneAt = null
            this.whiteFlashes = []
        },
        markFeedback(kind) {
            if (!this.active || this.t0 === null || this.firstFeedbackAt !== null) return
            this.firstFeedbackKind = kind
            requestAnimationFrame(() => {
                if (this.firstFeedbackAt === null) this.firstFeedbackAt = performance.now()
            })
        },
        inspectFrame() {
            if (this.active && document.documentElement) {
                const html = document.documentElement
                const theme = html.getAttribute('data-theme')
                const bg = readBg()
                if (bg.lum !== null) this.sampledFrames++
                if (theme === 'dark' && bg.lum !== null && bg.lum > 0.5) {
                    this.whiteFlashes.push({ t: performance.now(), theme, htmlBg: bg.htmlBg, bodyBg: bg.bodyBg, lum: Number(bg.lum.toFixed(3)) })
                }
                const btn = document.querySelector('header button[aria-pressed]')
                const band = document.querySelectorAll('[data-sweep-band]').length
                const gather = document.querySelectorAll('[data-glass-gather]').length
                const sweepAttr = html.hasAttribute('data-sweep')
                if (sweepAttr || band > 0 || gather > 0) {
                    this.sweepStarted = true
                    if (this.sweepSeenAt === null) this.sweepSeenAt = performance.now()
                    this.markFeedback(sweepAttr ? 'data-sweep' : band > 0 ? 'sweep-band' : 'glass-gather')
                }
                if (btn && btn.inert) {
                    this.markFeedback('button-inert')
                }
                if (this.t0 !== null && this.target && theme === this.target && this.themeReadableAt === null) {
                    const stored = localStorage.getItem('liquid-glass-theme')
                    const pressed = btn ? btn.getAttribute('aria-pressed') : null
                    const wantPressed = this.target === 'dark' ? 'true' : 'false'
                    if (stored === this.target && pressed === wantPressed) {
                        this.themeReadableAt = performance.now()
                        this.markFeedback('data-theme')
                    }
                }
                if (
                    this.t0 !== null &&
                    this.themeReadableAt !== null &&
                    this.animDoneAt === null &&
                    !sweepAttr &&
                    band === 0 &&
                    gather === 0 &&
                    document.querySelectorAll('[data-sweep-kept], [data-sweep-unnamed]').length === 0 &&
                    (!btn || !btn.inert)
                ) {
                    this.animDoneAt = performance.now()
                }
            }
            this.rafId = requestAnimationFrame(() => this.inspectFrame())
        },
    }
    const startObservers = () => {
        document.addEventListener('pointerdown', (e) => {
            const btn = document.querySelector('header button[aria-pressed]')
            if (!btn) return
            const r = btn.getBoundingClientRect()
            const inside = e.clientX >= r.left - 2 && e.clientX <= r.right + 2 && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2
            if (inside && window.__themeProbe.active) {
                const now = performance.now()
                if (window.__themeProbe.t0 === null) window.__themeProbe.t0 = now
                window.__themeProbe.clicks.push({
                    type: 'pointerdown',
                    t: now,
                    inert: btn.inert,
                    theme: document.documentElement.getAttribute('data-theme'),
                    pressed: btn.getAttribute('aria-pressed'),
                })
            }
        }, true)
        document.addEventListener('click', (e) => {
            const btn = document.querySelector('header button[aria-pressed]')
            if (btn && (e.target === btn || btn.contains(e.target)) && window.__themeProbe.active) {
                const now = performance.now()
                if (window.__themeProbe.t0 === null) window.__themeProbe.t0 = now
                window.__themeProbe.clicks.push({
                    type: 'click',
                    t: now,
                    inert: btn.inert,
                    theme: document.documentElement.getAttribute('data-theme'),
                    pressed: btn.getAttribute('aria-pressed'),
                })
            }
        }, true)
        new MutationObserver((records) => {
            const p = window.__themeProbe
            if (!p.active) return
            // Several toggles can commit in the same task, before this callback.
            const turns = records.filter(r => r.target === document.documentElement && r.attributeName === 'data-theme')
            let turnIndex = 0
            for (const rec of records) {
                if (rec.type === 'attributes' && rec.target === document.documentElement) {
                    if (rec.attributeName === 'data-theme') {
                        const now = performance.now()
                        const val = turns[++turnIndex]?.oldValue ?? document.documentElement.getAttribute('data-theme')
                        const bg = readBg()
                        p.themeEvents.push({
                            t: now,
                            theme: val,
                            hasDataSweep: document.documentElement.hasAttribute('data-sweep'),
                            htmlBg: bg.htmlBg,
                            bodyBg: bg.bodyBg,
                            lum: bg.lum,
                        })
                        p.markFeedback('data-theme')
                    } else if (rec.attributeName === 'data-sweep' && document.documentElement.hasAttribute('data-sweep')) {
                        p.sweepStarted = true
                        if (p.sweepSeenAt === null) p.sweepSeenAt = performance.now()
                        p.markFeedback('data-sweep')
                    }
                } else if (rec.type === 'childList') {
                    for (const node of rec.addedNodes) {
                        if (node instanceof Element && (node.hasAttribute('data-sweep-band') || node.hasAttribute('data-glass-gather'))) {
                            p.sweepStarted = true
                            if (p.sweepSeenAt === null) p.sweepSeenAt = performance.now()
                            p.markFeedback(node.hasAttribute('data-sweep-band') ? 'sweep-band' : 'glass-gather')
                        }
                    }
                }
            }
        }).observe(document.documentElement, {
            attributes: true,
            attributeOldValue: true,
            attributeFilter: ['data-theme', 'data-sweep'],
            childList: true,
            subtree: true,
        })
    }
    // Start before DOMContentLoaded so that a flash during first paint counts.
    requestAnimationFrame(() => window.__themeProbe.inspectFrame())
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startObservers, { once: true })
    } else {
        startObservers()
    }
}"""


def percentile(values, q):
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return round(ordered[0], 2)
    pos = (len(ordered) - 1) * q
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return round(ordered[lo], 2)
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * (pos - lo), 2)


def make_page(browser, origin, errors, env, *, dark=False):
    page = site["new_page"](browser, origin, errors, dark=dark)
    if env == "reduced":
        page.emulate_media(reduced_motion="reduce")
    else:
        page.emulate_media(reduced_motion="no-preference")
    if env == "no-vt":
        page.add_init_script(NO_VT_INIT)
    page.add_init_script(PROBE_INIT)
    return page


def wait_hydrated_button(page):
    btn = page.locator(THEME_BUTTON).first
    expect(btn).to_be_visible()
    page.wait_for_function("""() => {
        const btn = document.querySelector('header button[aria-pressed]')
        return Boolean(btn && Object.keys(btn).some(k => k.startsWith('__reactProps')))
    }""", timeout=15000)
    return btn


def wait_ready(page, path):
    site["open_page"](page, path)
    btn = wait_hydrated_button(page)
    page.wait_for_load_state("load")
    # Park cursor away from ThemeToggle to avoid premature warmTheme hover.
    page.mouse.move(8, 8)
    return btn


def button_center(btn):
    box = btn.bounding_box()
    assert box and box["width"] > 0 and box["height"] > 0, "theme toggle has no bounding box"
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def read_snapshot(page):
    return page.evaluate("""() => {
        const html = document.documentElement
        const btn = document.querySelector('header button[aria-pressed]')
        const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : ''
        const htmlBg = getComputedStyle(html).backgroundColor
        const meta = Array.from(document.querySelectorAll('meta[name="theme-color"]')).map(m => m.getAttribute('content'))
        return {
            path: location.pathname,
            theme: html.getAttribute('data-theme'),
            colorScheme: html.style.colorScheme,
            pressed: btn ? btn.getAttribute('aria-pressed') : null,
            inert: btn ? Boolean(btn.inert) : null,
            stored: localStorage.getItem('liquid-glass-theme'),
            metaThemeColor: meta,
            htmlBg,
            bodyBg,
            hasDataSweep: html.hasAttribute('data-sweep'),
            bandCount: document.querySelectorAll('[data-sweep-band]').length,
            gatherCount: document.querySelectorAll('[data-glass-gather]').length,
            keptCount: document.querySelectorAll('[data-sweep-kept]').length,
            unnamedCount: document.querySelectorAll('[data-sweep-unnamed]').length,
            styleCount: document.querySelectorAll('style[data-sweep-css]').length,
            hasViewTransitionApi: typeof document.startViewTransition === 'function',
            reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        }
    }""")


def wait_settled(page, timeout_ms=4000):
    page.wait_for_function("""() => {
        const html = document.documentElement
        const btn = document.querySelector('header button[aria-pressed]')
        return !html.hasAttribute('data-sweep')
            && document.querySelectorAll('[data-sweep-band], [data-glass-gather], [data-sweep-kept], [data-sweep-unnamed]').length === 0
            && (!btn || !btn.inert)
    }""", timeout=timeout_ms)
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def check_reload_consistency(page, expected_theme):
    page.reload(wait_until="domcontentloaded")
    wait_hydrated_button(page)
    page.wait_for_load_state("load")
    wait_settled(page)
    snap = read_snapshot(page)
    probe = page.evaluate("""() => {
        const { sampledFrames, whiteFlashes } = window.__themeProbe
        return { sampledFrames, whiteFlashes }
    }""")
    assert probe["sampledFrames"] > 0, "reload had no measurable background frames"
    consistent = (
        snap["theme"] == expected_theme
        and snap["stored"] == expected_theme
        and snap["pressed"] == ("true" if expected_theme == "dark" else "false")
        and snap["colorScheme"] == expected_theme
    )
    return snap, consistent, probe["whiteFlashes"]


def install_lazy_sweep_delay_route(page, delay_ms):
    """Wrap theme.ts's dynamic sweep() promise inside the served theme chunk on the isolated loopback site."""
    patched = {"count": 0}

    def patch_theme(route):
        path = urlsplit(route.request.url).path
        if not THEME_CHUNK_RE.search(path):
            return route.fallback()
        response = route.fetch(max_redirects=0)
        assert response.status == 200, f"unexpected theme chunk status {response.status}"
        body = response.text()
        if delay_ms > 0:
            replacement = (
                f"=>new Promise(r=>setTimeout(r,{delay_ms})).then(()"
                + r"\1"
                + ")"
            )
            new_body, count = SWEEP_IMPORT_RE.subn(replacement, body, count=1)
            assert count == 1, f"failed to locate sweep() import in {path}"
            patched["count"] += 1
            body = new_body
        headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
        route.fulfill(status=response.status, headers=headers, body=body)

    page.route("/assets/theme-*.js", patch_theme)
    return patched


def run_matrix_cell(browser, origin, env, route, nav_target, op):
    errors = []
    chunks_before_click = []
    chunks_after_click = []
    clicked = {"yes": False}
    page = make_page(browser, origin, errors, env, dark=False)

    def track_chunk(request):
        path = urlsplit(request.url).path
        if SWEEP_CHUNK_RE.search(path):
            (chunks_after_click if clicked["yes"] else chunks_before_click).append(path)

    page.on("request", track_chunk)
    try:
        btn = wait_ready(page, route)
        before = read_snapshot(page)
        assert before["theme"] == "light" and before["pressed"] == "false", f"unexpected initial state: {before}"
        cx, cy = button_center(btn)

        expected_parity = {
            "single": "dark",
            "double": "light",
            "triple": "dark",
            "navigate": "dark",
        }[op]
        expected_theme_events = {"single": 1, "double": 2, "triple": 3, "navigate": 1}[op]

        page.evaluate("target => window.__themeProbe.arm(target)", expected_parity)
        clicked["yes"] = True

        if op == "single":
            page.mouse.click(cx, cy)
            page.wait_for_timeout(900 if env == "normal" else 120)
            wait_settled(page)
        elif op == "double":
            page.mouse.click(cx, cy)
            page.wait_for_timeout(160 if env == "normal" else 40)
            page.mouse.click(cx, cy)
            page.wait_for_timeout(1050 if env == "normal" else 160)
            wait_settled(page)
        elif op == "triple":
            page.mouse.click(cx, cy)
            page.wait_for_timeout(140 if env == "normal" else 35)
            page.mouse.click(cx, cy)
            page.wait_for_timeout(140 if env == "normal" else 35)
            page.mouse.click(cx, cy)
            page.wait_for_timeout(1150 if env == "normal" else 180)
            wait_settled(page)
        elif op == "navigate":
            link = page.locator(f'header a[href="{nav_target}"]').first
            expect(link).to_be_visible()
            lbox = link.bounding_box()
            assert lbox, f"nav link {nav_target} missing"
            lx, ly = lbox["x"] + lbox["width"] / 2, lbox["y"] + lbox["height"] / 2
            page.mouse.click(cx, cy)
            page.wait_for_timeout(150 if env == "normal" else 25)
            page.mouse.click(lx, ly)
            expect(page).to_have_url(re.compile(re.escape(nav_target) + r"(?:$|[?#])"), timeout=10000)
            page.wait_for_load_state("load")
            page.wait_for_timeout(900 if env == "normal" else 120)
            wait_settled(page)

        after = read_snapshot(page)
        chunks_during_op = len(chunks_after_click)
        probe = page.evaluate("""() => ({
            sweepStarted: window.__themeProbe.sweepStarted,
            clicks: window.__themeProbe.clicks,
            themeEvents: window.__themeProbe.themeEvents,
            whiteFlashes: window.__themeProbe.whiteFlashes,
        })""")

        reload_snap, reload_matches_actual, reload_flashes = check_reload_consistency(page, after["theme"])
        internal_consistent = (
            after["theme"] == after["stored"]
            and after["pressed"] == ("true" if after["theme"] == "dark" else "false")
            and after["colorScheme"] == after["theme"]
            and reload_matches_actual
        )
        parity_match = (
            after["theme"] == expected_parity
            and reload_snap["theme"] == expected_parity
            and [ev["theme"] for ev in probe["themeEvents"]] == ["dark", "light", "dark"][:expected_theme_events]
        )
        residual = (
            after["hasDataSweep"]
            or after["bandCount"] > 0
            or after["gatherCount"] > 0
            or after["keptCount"] > 0
            or after["unnamedCount"] > 0
            or bool(after["inert"])
        )
        sweep_expectation_ok = (probe["sweepStarted"] is True) if env == "normal" else (probe["sweepStarted"] is False)
        flashes = probe["whiteFlashes"] + reload_flashes

        return {
            "env": env,
            "route": route,
            "op": op,
            "nav_target": nav_target if op == "navigate" else None,
            "expected_theme": expected_parity,
            "expected_theme_events": expected_theme_events,
            "actual_theme": after["theme"],
            "pressed": after["pressed"],
            "stored": after["stored"],
            "reload_theme": reload_snap["theme"],
            "reload_pressed": reload_snap["pressed"],
            "internal_consistent": internal_consistent,
            "parity_match": parity_match,
            "sweep_started": probe["sweepStarted"],
            "sweep_expectation_ok": sweep_expectation_ok,
            "residual_mask": residual,
            "white_flashes": len(flashes),
            "clicks_seen": len(probe["clicks"]),
            "click_trace": probe["clicks"],
            "theme_events": len(probe["themeEvents"]),
            "chunks_before_click": len(chunks_before_click),
            "chunks_after_click": chunks_during_op,
            "errors": errors,
        }
    finally:
        page.context.close()


def run_early_nav_check(browser, origin):
    """Click theme toggle, then navigate 40ms later while still in gather/snap phase (before data-theme flips)."""
    errors = []
    page = make_page(browser, origin, errors, "normal", dark=False)
    try:
        btn = wait_ready(page, "/")
        cx, cy = button_center(btn)
        link = page.locator('header a[href="/components"]').first
        lbox = link.bounding_box()
        assert lbox
        lx, ly = lbox["x"] + lbox["width"] / 2, lbox["y"] + lbox["height"] / 2
        page.evaluate("() => window.__themeProbe.arm('dark')")
        page.mouse.click(cx, cy)
        page.wait_for_timeout(40)
        page.mouse.click(lx, ly)
        expect(page).to_have_url(re.compile(r"/components(?:$|[?#])"), timeout=10000)
        page.wait_for_load_state("load")
        page.wait_for_timeout(950)
        wait_settled(page)
        after = read_snapshot(page)
        probe = page.evaluate("""() => ({
            sweepStarted: window.__themeProbe.sweepStarted,
            themeEvents: window.__themeProbe.themeEvents,
            whiteFlashes: window.__themeProbe.whiteFlashes,
        })""")
        reload_snap, reload_ok, reload_flashes = check_reload_consistency(page, after["theme"])
        return {
            "delay_to_nav_ms": 40,
            "final_path": after["path"],
            "actual_theme": after["theme"],
            "pressed": after["pressed"],
            "stored": after["stored"],
            "reload_theme": reload_snap["theme"],
            "internal_consistent": reload_ok and after["theme"] == "dark" and after["pressed"] == "true",
            "sweep_started": probe["sweepStarted"],
            "residual_mask": after["hasDataSweep"] or after["bandCount"] > 0 or after["gatherCount"] > 0 or bool(after["inert"]),
            "white_flashes": len(probe["whiteFlashes"] + reload_flashes),
            "errors": errors,
        }
    finally:
        page.context.close()


def run_lazy_pending_double_click_repro(browser, origin, delay_ms=250):
    """Minimal repro: rapid double-click while theme.ts sweep() dynamic import is pending for delay_ms."""
    errors = []
    page = make_page(browser, origin, errors, "normal", dark=False)
    patched = install_lazy_sweep_delay_route(page, delay_ms)
    try:
        btn = wait_ready(page, "/docs/installation")
        cx, cy = button_center(btn)
        page.evaluate("() => window.__themeProbe.arm('light')")
        page.mouse.click(cx, cy)
        page.wait_for_timeout(60)
        page.mouse.click(cx, cy)
        page.wait_for_timeout(delay_ms + 1100)
        wait_settled(page)
        after = read_snapshot(page)
        probe = page.evaluate("""() => ({
            sweepStarted: window.__themeProbe.sweepStarted,
            sweepSeenAt: window.__themeProbe.sweepSeenAt,
            clicks: window.__themeProbe.clicks,
            themeEvents: window.__themeProbe.themeEvents,
            whiteFlashes: window.__themeProbe.whiteFlashes,
        })""")
        patched_before_reload = patched["count"]
        reload_snap, reload_matches_actual, reload_flashes = check_reload_consistency(page, after["theme"])
        flipped_before_sweep = any(ev["t"] < probe["sweepSeenAt"] for ev in probe["themeEvents"]) if probe["sweepSeenAt"] is not None else False
        return {
            "delay_ms": delay_ms,
            "patched_theme_chunks": patched_before_reload,
            "expected_theme": "light",
            "actual_theme": after["theme"],
            "pressed": after["pressed"],
            "stored": after["stored"],
            "reload_theme": reload_snap["theme"],
            "reload_matches_actual": reload_matches_actual,
            "parity_match": after["theme"] == "light" and [ev["theme"] for ev in probe["themeEvents"]] == ["dark", "light"],
            "flipped_before_data_sweep": flipped_before_sweep,
            "sweep_started": probe["sweepStarted"],
            "click_trace": probe["clicks"],
            "theme_events": probe["themeEvents"],
            "white_flashes": len(probe["whiteFlashes"] + reload_flashes),
            "errors": errors,
        }
    finally:
        page.context.close()


def summarize_series(samples, *, label, route, delay_ms, warmup, rounds, errors_total):
    ff = [s["first_feedback_ms"] for s in samples if s["first_feedback_ms"] is not None]
    tr = [s["theme_readable_ms"] for s in samples if s["theme_readable_ms"] is not None]
    ad = [s["anim_done_ms"] for s in samples if s["anim_done_ms"] is not None]
    lr = [s["load_to_ready_ms"] for s in samples if s.get("load_to_ready_ms") is not None]
    med_ad = statistics.median(ad) if ad else None
    anomalies = [
        s for s in samples
        if (not s["ok"]) or (med_ad and s["anim_done_ms"] and s["anim_done_ms"] > med_ad * 1.5)
    ]
    return {
        "label": label,
        "route": route,
        "delay_ms": delay_ms,
        "warmup": warmup,
        "rounds": rounds,
        "errors": errors_total,
        "load_to_ready": {"p50_ms": percentile(lr, 0.50), "p95_ms": percentile(lr, 0.95), "min_ms": min(lr) if lr else None, "max_ms": max(lr) if lr else None},
        "first_feedback": {"p50_ms": percentile(ff, 0.50), "p95_ms": percentile(ff, 0.95), "min_ms": min(ff) if ff else None, "max_ms": max(ff) if ff else None},
        "theme_readable": {"p50_ms": percentile(tr, 0.50), "p95_ms": percentile(tr, 0.95), "min_ms": min(tr) if tr else None, "max_ms": max(tr) if tr else None},
        "anim_done": {"p50_ms": percentile(ad, 0.50), "p95_ms": percentile(ad, 0.95), "min_ms": min(ad) if ad else None, "max_ms": max(ad) if ad else None},
        "anomalies": anomalies,
        "samples": samples,
    }


def run_latency_series(browser, origin, *, mode, delay_ms, warmup, rounds, route="/docs/installation"):
    """mode='chunk' delays /assets/glass-sweep-*.js (real bundle); mode='lazy-import' delays theme.ts sweep()."""
    samples = []
    errors_total = 0
    for idx in range(warmup + rounds):
        errors = []
        intercepted_before = []
        intercepted_after = []
        clicked = {"yes": False}
        page = make_page(browser, origin, errors, "normal", dark=False)

        if mode == "chunk":
            def maybe_delay_chunk(r):
                path = urlsplit(r.request.url).path
                if SWEEP_CHUNK_RE.search(path):
                    (intercepted_after if clicked["yes"] else intercepted_before).append(path)
                    if delay_ms > 0:
                        page.wait_for_timeout(delay_ms)
                r.fallback()

            page.route("/assets/glass-sweep-*.js", maybe_delay_chunk)
        elif mode == "lazy-import":
            patched = install_lazy_sweep_delay_route(page, delay_ms)
            page.on(
                "request",
                lambda r: (intercepted_after if clicked["yes"] else intercepted_before).append(urlsplit(r.url).path)
                if SWEEP_CHUNK_RE.search(urlsplit(r.url).path) else None,
            )

        try:
            site["open_page"](page, route)
            btn = wait_hydrated_button(page)
            load_to_ready_ms = page.evaluate("() => Math.round(performance.now() * 100) / 100")
            page.wait_for_load_state("load")
            page.mouse.move(8, 8)
            cx, cy = button_center(btn)
            page.evaluate("() => window.__themeProbe.arm('dark')")
            clicked["yes"] = True
            page.mouse.click(cx, cy)
            page.wait_for_function("() => window.__themeProbe.animDoneAt !== null", timeout=8000)
            wait_settled(page)
            snap = read_snapshot(page)
            if delay_ms > 0:
                if mode == "lazy-import":
                    assert patched["count"], "theme import delay was not applied"
                else:
                    assert intercepted_before or intercepted_after, "sweep chunk delay was not applied"
            timing = page.evaluate("""() => {
                const p = window.__themeProbe
                return {
                    firstFeedbackMs: p.firstFeedbackAt !== null && p.t0 !== null ? p.firstFeedbackAt - p.t0 : null,
                    firstFeedbackKind: p.firstFeedbackKind,
                    themeReadableMs: p.themeReadableAt !== null && p.t0 !== null ? p.themeReadableAt - p.t0 : null,
                    animDoneMs: p.animDoneAt !== null && p.t0 !== null ? p.animDoneAt - p.t0 : null,
                    sweepStarted: p.sweepStarted,
                    whiteFlashes: p.whiteFlashes.length,
                }
            }""")
            ok = (
                not errors
                and snap["theme"] == "dark"
                and snap["pressed"] == "true"
                and snap["stored"] == "dark"
                and timing["sweepStarted"] is True
                and timing["firstFeedbackMs"] is not None
                and timing["themeReadableMs"] is not None
                and timing["animDoneMs"] is not None
                and timing["whiteFlashes"] == 0
            )
            if not ok:
                errors_total += 1
            if idx >= warmup:
                samples.append({
                    "round": idx - warmup + 1,
                    "ok": ok,
                    "chunks_before_click": len(intercepted_before),
                    "chunks_after_click": len(intercepted_after),
                    "load_to_ready_ms": load_to_ready_ms,
                    "first_feedback_ms": round(timing["firstFeedbackMs"], 2) if timing["firstFeedbackMs"] is not None else None,
                    "first_feedback_kind": timing["firstFeedbackKind"],
                    "theme_readable_ms": round(timing["themeReadableMs"], 2) if timing["themeReadableMs"] is not None else None,
                    "anim_done_ms": round(timing["animDoneMs"], 2) if timing["animDoneMs"] is not None else None,
                    "errors": errors,
                })
        finally:
            page.context.close()

    return summarize_series(
        samples,
        label=f"{mode}-{delay_ms}ms",
        route=route,
        delay_ms=delay_ms,
        warmup=warmup,
        rounds=rounds,
        errors_total=errors_total,
    )


def resolve_chromium_executable(pw):
    default_path = Path(pw.chromium.executable_path)
    if default_path.exists():
        return None
    cache_root = default_path.parents[2] if len(default_path.parents) >= 3 else None
    if cache_root and cache_root.is_dir():
        for pattern in (
            "chromium-*/chrome-win64/chrome.exe",
            "chromium-*/chrome-linux/chrome",
            "chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium",
            "chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe",
            "chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell",
        ):
            matches = sorted(cache_root.glob(pattern), reverse=True)
            if matches:
                return str(matches[0])
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--delay-ms", type=int, default=250)
    parser.add_argument("--warmup", type=int, default=2)
    parser.add_argument("--rounds", type=int, default=10)
    parser.add_argument("--json", action="store_true", help="Emit full JSON summary at the end")
    parser.add_argument("--strict-parity", action="store_true", help="Fail if rapid reverse clicks during sweep are dropped")
    args = parser.parse_args()
    if args.rounds < 1 or args.warmup < 0 or args.delay_ms < 0:
        parser.error("rounds must be positive and warmup and delay-ms must be nonnegative")

    with site["fixture"]() as origin, sync_playwright() as pw:
        launch_kwargs = {
            "headless": True,
            "args": [
                "--disable-background-networking",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                "--proxy-server=http://blocked.invalid",
                f"--proxy-bypass-list=<-loopback>;{origin}",
            ],
        }
        executable = resolve_chromium_executable(pw)
        if executable:
            launch_kwargs["executable_path"] = executable
        with pw.chromium.launch(**launch_kwargs) as browser:
            chromium_version = browser.version
            print(f"ENV chromium={chromium_version} python={platform.python_version()} os={platform.system()}")

            matrix = []
            for env in ENVS:
                for route, nav_target in ROUTES:
                    for op in ("single", "double", "triple", "navigate"):
                        row = run_matrix_cell(browser, origin, env, route, nav_target, op)
                        matrix.append(row)
                        status = "PASS" if (
                            row["internal_consistent"]
                            and row["parity_match"]
                            and not row["residual_mask"]
                            and row["white_flashes"] == 0
                            and row["sweep_expectation_ok"]
                            and not row["errors"]
                        ) else "FINDING"
                        print(
                            f"{status:7s} env={env:7s} route={route:18s} op={op:8s} "
                            f"exp={row['expected_theme']:5s} got={row['actual_theme']:5s} "
                            f"ev={row['theme_events']}/{row['expected_theme_events']} "
                            f"pressed={row['pressed']:5s} reload={row['reload_theme']:5s} "
                            f"sweep={str(row['sweep_started']):5s} residual={row['residual_mask']} "
                            f"flashes={row['white_flashes']} preChunk={row['chunks_before_click']} "
                            f"postChunk={row['chunks_after_click']} errs={len(row['errors'])}"
                        )

            early_nav = run_early_nav_check(browser, origin)
            print(
                f"CHECK   early_nav(40ms) path={early_nav['final_path']} got={early_nav['actual_theme']} "
                f"pressed={early_nav['pressed']} reload={early_nav['reload_theme']} "
                f"sweep={early_nav['sweep_started']} residual={early_nav['residual_mask']} "
                f"flashes={early_nav['white_flashes']} errs={len(early_nav['errors'])}"
            )

            lazy_repro = run_lazy_pending_double_click_repro(browser, origin, delay_ms=args.delay_ms)
            print(
                f"REPRO   lazy_pending_double_click({args.delay_ms}ms) "
                f"exp={lazy_repro['expected_theme']} got={lazy_repro['actual_theme']} "
                f"ev={len(lazy_repro['theme_events'])}/2 flipped_before_sweep={lazy_repro['flipped_before_data_sweep']} "
                f"pressed={lazy_repro['pressed']} reload={lazy_repro['reload_theme']} "
                f"sweep={lazy_repro['sweep_started']} flashes={lazy_repro['white_flashes']} errs={len(lazy_repro['errors'])}"
            )

            bench_chunk_delayed = run_latency_series(
                browser, origin, mode="chunk", delay_ms=args.delay_ms, warmup=args.warmup, rounds=args.rounds
            )
            bench_chunk_recovered = run_latency_series(
                browser, origin, mode="chunk", delay_ms=0, warmup=args.warmup, rounds=args.rounds
            )
            bench_lazy_delayed = run_latency_series(
                browser, origin, mode="lazy-import", delay_ms=args.delay_ms, warmup=args.warmup, rounds=args.rounds
            )
            bench_lazy_recovered = run_latency_series(
                browser, origin, mode="lazy-import", delay_ms=0, warmup=args.warmup, rounds=args.rounds
            )

            for bench in (bench_chunk_delayed, bench_chunk_recovered, bench_lazy_delayed, bench_lazy_recovered):
                print(
                    f"BENCH   {bench['label']:18s} warmup={bench['warmup']} rounds={bench['rounds']} "
                    f"ready=P50:{bench['load_to_ready']['p50_ms']}ms/P95:{bench['load_to_ready']['p95_ms']}ms "
                    f"first_frame=P50:{bench['first_feedback']['p50_ms']}ms/P95:{bench['first_feedback']['p95_ms']}ms "
                    f"readable=P50:{bench['theme_readable']['p50_ms']}ms/P95:{bench['theme_readable']['p95_ms']}ms "
                    f"done=P50:{bench['anim_done']['p50_ms']}ms/P95:{bench['anim_done']['p95_ms']}ms "
                    f"errs={bench['errors']} anomalies={len(bench['anomalies'])}"
                )

            summary = {
                "chromium": chromium_version,
                "python": platform.python_version(),
                "os": platform.system(),
                "matrix": matrix,
                "early_nav_40ms": early_nav,
                "lazy_pending_double_click": lazy_repro,
                "bench_chunk_delayed": bench_chunk_delayed,
                "bench_chunk_recovered": bench_chunk_recovered,
                "bench_lazy_delayed": bench_lazy_delayed,
                "bench_lazy_recovered": bench_lazy_recovered,
            }
            if args.json:
                print("JSON_SUMMARY_BEGIN")
                print(json.dumps(summary, ensure_ascii=False, indent=2))
                print("JSON_SUMMARY_END")

            for row in matrix:
                assert not row["errors"], f"browser errors in {row['env']} {row['route']} {row['op']}: {row['errors']}"
                assert row["internal_consistent"], f"state mismatch in {row['env']} {row['route']} {row['op']}: {row}"
                assert not row["residual_mask"], f"residual sweep mask in {row['env']} {row['route']} {row['op']}: {row}"
                assert row["white_flashes"] == 0, f"white flash in {row['env']} {row['route']} {row['op']}"
                assert row["sweep_expectation_ok"], f"sweep expectation failed in {row['env']} {row['route']} {row['op']}: {row}"
                if args.strict_parity or row["env"] != "normal" or row["op"] in ("single", "navigate"):
                    assert row["parity_match"], f"parity mismatch in {row['env']} {row['route']} {row['op']}: {row}"
            assert early_nav["internal_consistent"] and not early_nav["residual_mask"] and early_nav["white_flashes"] == 0 and not early_nav["errors"], early_nav
            assert not lazy_repro["errors"] and not lazy_repro["white_flashes"], lazy_repro
            assert lazy_repro["sweep_started"] and not lazy_repro["flipped_before_data_sweep"], lazy_repro
            assert args.delay_ms == 0 or lazy_repro["patched_theme_chunks"], lazy_repro
            assert lazy_repro["reload_matches_actual"] and lazy_repro["stored"] == lazy_repro["actual_theme"], lazy_repro
            assert lazy_repro["pressed"] == ("true" if lazy_repro["actual_theme"] == "dark" else "false"), lazy_repro
            if args.strict_parity:
                assert lazy_repro["parity_match"], lazy_repro
            for bench in (bench_chunk_delayed, bench_chunk_recovered, bench_lazy_delayed, bench_lazy_recovered):
                assert bench["errors"] == 0, f"{bench['label']} errors: {bench['errors']}"
            print("PASS verify-theme-turn checks")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    main()
