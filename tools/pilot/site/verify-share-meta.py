"""Observation report for share metadata, canonical/hreflang consistency, and stale-meta behavior.

Runs against the isolated local site fixture (backend/tools/fixture/run.mjs --site)
with zero external network access, and optionally inspects a static build directory.
Distinguishes script runtime errors (crashes, layout overflow, off-site requests)
from observed site metadata deviations (status mismatches, origin mismatches/mixing,
duplicate <head> tags, SPA stale metadata, and missing expected noindex).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from contextlib import contextmanager
from html.parser import HTMLParser
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[3]
DESKTOP = {"width": 1440, "height": 960}
MOBILE = {"width": 390, "height": 844}
LOCAL_HOST_RE = re.compile(r"https?://(?:127\.0\.0\.1|localhost|0\.0\.0\.0)(?::\d+)?")


class HeadHTMLParser(HTMLParser):
    """Minimal, stdlib-only parser for <html lang> and <head> metadata."""

    def __init__(self) -> None:
        super().__init__()
        self.in_head = False
        self.in_title = False
        self._buf: list[str] = []
        self.lang: str | None = None
        self.titles: list[str] = []
        self.metas: list[dict[str, str]] = []
        self.links: list[dict[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        data = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        if t == "html":
            self.lang = data.get("lang")
        elif t == "head":
            self.in_head = True
        elif self.in_head and t == "title":
            self.in_title = True
            self._buf = []
        elif self.in_head and t == "meta":
            self.metas.append(data)
        elif self.in_head and t == "link":
            self.links.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "head":
            self.in_head = False
        elif t == "title" and self.in_title:
            self.in_title = False
            self.titles.append("".join(self._buf))

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self._buf.append(data)


def parse_head_html(html: str) -> dict:
    parser = HeadHTMLParser()
    parser.feed(html)

    def meta_all(attr: str, key: str) -> list[str]:
        return [m.get("content", "") for m in parser.metas if m.get(attr) == key]

    canonicals = [l.get("href", "") for l in parser.links if l.get("rel") == "canonical"]
    hreflangs = [
        {"hreflang": l.get("hreflang", ""), "href": l.get("href", "")}
        for l in parser.links
        if l.get("rel") == "alternate" and l.get("hreflang")
    ]
    head_end = html.lower().find("</head>")
    head_raw = html[:head_end] if head_end >= 0 else html
    urls = sorted(set(re.findall(r"https?://[^\"'\s<>\\)]+", head_raw)))
    origins = sorted(
        set(f"{urlsplit(u).scheme}://{urlsplit(u).netloc}" for u in urls if urlsplit(u).netloc)
    )
    return {
        "lang": parser.lang,
        "titles": parser.titles,
        "title": parser.titles[-1] if parser.titles else "",
        "description": meta_all("name", "description"),
        "robots": meta_all("name", "robots"),
        "canonical": canonicals,
        "hreflangs": hreflangs,
        "og:title": meta_all("property", "og:title"),
        "og:description": meta_all("property", "og:description"),
        "og:url": meta_all("property", "og:url"),
        "og:image": meta_all("property", "og:image"),
        "og:image:alt": meta_all("property", "og:image:alt"),
        "og:locale": meta_all("property", "og:locale"),
        "og:site_name": meta_all("property", "og:site_name"),
        "og:type": meta_all("property", "og:type"),
        "twitter:card": meta_all("name", "twitter:card"),
        "twitter:title": meta_all("name", "twitter:title"),
        "twitter:description": meta_all("name", "twitter:description"),
        "twitter:image": meta_all("name", "twitter:image"),
        "twitter:image:alt": meta_all("name", "twitter:image:alt"),
        "head_origins": origins,
    }


def extract_dom_head(page) -> dict:
    return page.evaluate(
        """() => {
            const head = document.head;
            const metas = Array.from(head.querySelectorAll('meta'));
            const links = Array.from(head.querySelectorAll('link'));
            const metaAll = (attr, key) => metas
                .filter(m => m.getAttribute(attr) === key)
                .map(m => m.getAttribute('content') || '');
            const canonical = links
                .filter(l => l.getAttribute('rel') === 'canonical')
                .map(l => l.getAttribute('href') || '');
            const hreflangs = links
                .filter(l => l.getAttribute('rel') === 'alternate' && l.getAttribute('hreflang'))
                .map(l => ({ hreflang: l.getAttribute('hreflang') || '', href: l.getAttribute('href') || '' }));
            const headUrls = Array.from(new Set(
                [...canonical, ...hreflangs.map(h => h.href), ...metaAll('property', 'og:url'), ...metaAll('property', 'og:image'), ...metaAll('name', 'twitter:image')]
                    .filter(Boolean)
            ));
            const headOrigins = Array.from(new Set(headUrls.map(u => {
                try { return new URL(u).origin } catch { return '' }
            }).filter(Boolean))).sort();
            return {
                url: location.href,
                pathname: location.pathname + location.search,
                lang: document.documentElement.getAttribute('lang'),
                documentTitle: document.title,
                titleTags: Array.from(head.querySelectorAll('title')).map(t => t.textContent || ''),
                description: metaAll('name', 'description'),
                robots: metaAll('name', 'robots'),
                canonical,
                hreflangs,
                'og:title': metaAll('property', 'og:title'),
                'og:description': metaAll('property', 'og:description'),
                'og:url': metaAll('property', 'og:url'),
                'og:image': metaAll('property', 'og:image'),
                'og:image:alt': metaAll('property', 'og:image:alt'),
                'og:locale': metaAll('property', 'og:locale'),
                'og:site_name': metaAll('property', 'og:site_name'),
                'og:type': metaAll('property', 'og:type'),
                'twitter:card': metaAll('name', 'twitter:card'),
                'twitter:title': metaAll('name', 'twitter:title'),
                'twitter:description': metaAll('name', 'twitter:description'),
                'twitter:image': metaAll('name', 'twitter:image'),
                'twitter:image:alt': metaAll('name', 'twitter:image:alt'),
                head_origins: headOrigins,
                overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
                h1: document.querySelector('h1')?.textContent?.trim() || '',
                notFound: !!document.querySelector('main[data-not-found]'),
                unlisted: !!document.querySelector('[data-unlisted]'),
            };
        }"""
    )


def http_get(origin: str, path: str) -> dict:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(origin + path, headers={"Accept-Encoding": "identity"})
    try:
        with opener.open(req, timeout=10) as resp:
            status = resp.status
            headers = {k.lower(): v for k, v in resp.headers.items()}
            robots_headers = resp.headers.get_all("X-Robots-Tag", [])
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        status = err.code
        headers = {k.lower(): v for k, v in err.headers.items()}
        robots_headers = err.headers.get_all("X-Robots-Tag", [])
        body = err.read().decode("utf-8", "replace")
    parsed = parse_head_html(body) if "text/html" in headers.get("content-type", "") else {}
    return {
        "path": path,
        "status": status,
        "content_type": headers.get("content-type", ""),
        "x_swan_handler": headers.get("x-swan-handler", ""),
        "x_robots_tag": ", ".join(robots_headers),
        "x_robots_tag_values": robots_headers,
        "head": parsed,
        "raw_json": json.loads(body) if "application/json" in headers.get("content-type", "") else None,
    }


@contextmanager
def fixture():
    allowed = set(
        "path pathext systemroot windir comspec home userprofile appdata localappdata "
        "temp tmp tmpdir gopath gomodcache gocache".split()
    )
    child = subprocess.Popen(
        ["node", "backend/tools/fixture/run.mjs", "--site"],
        cwd=ROOT,
        env={k: v for k, v in os.environ.items() if k.lower() in allowed},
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

    output = Thread(target=read_output, daemon=True)
    output.start()
    origin = None
    try:
        try:
            origin = ready.get(timeout=180)
        except Empty:
            raise RuntimeError("Local site did not report readiness within three minutes") from None
        if not origin or child.poll() is not None:
            raise RuntimeError("Local site failed to start. Check the frontend build and fixture prerequisites.")
        yield origin
    finally:
        try:
            assert child.stdin is not None
            child.stdin.write(b"\n")
            child.stdin.close()
        except BrokenPipeError:
            pass
        status = child.wait(timeout=90)
        output.join(timeout=5)
        if child.stdout is not None:
            child.stdout.close()
        if status and origin:
            raise RuntimeError("Local site fixture exited unsuccessfully")


def new_context(browser, origin: str, errors: list[str], expected_4xx: set[tuple[str, int]], *, mobile: bool = False):
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="reduce",
        viewport=MOBILE if mobile else DESKTOP,
        is_mobile=mobile,
        has_touch=mobile,
        color_scheme="light",
    )
    context.set_default_timeout(15000)

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            return route.continue_()
        errors.append(f"blocked off-site request: {route.request.url}")
        route.abort()

    def block_socket(socket):
        errors.append("blocked websocket")
        socket.close()

    def on_response(response):
        if response.status >= 400:
            path_q = urlsplit(response.url)
            rel = path_q.path + (("?" + path_q.query) if path_q.query else "")
            if (rel, response.status) not in expected_4xx and (path_q.path, response.status) not in expected_4xx:
                errors.append(f"unexpected {response.status} on {rel} ({response.request.resource_type})")

    def on_weberror(event):
        errors.append(f"browser {event.error.name}: {event.error.message[:160]}")

    context.add_init_script(
        """if (globalThis.ServiceWorkerContainer) {
            Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
                value: async () => { throw new Error("Service workers disabled for local verification") }
            })
        }"""
    )
    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.route("**/*", local_only)
    context.route_web_socket("**/*", block_socket)
    context.on("response", on_response)
    context.on("weberror", on_weberror)
    return context


def wait_hydrated(page) -> None:
    page.wait_for_load_state("load")
    page.evaluate(
        """async () => {
            const deadline = performance.now() + 10000;
            const params = new URLSearchParams(location.search);
            const ready = () => {
                if (window.$_TSR || document.querySelector('main[aria-busy="true"]')) return false;
                if (document.querySelector('main[data-not-found],main[data-unlisted]')) return true;
                if (params.has('project')) return document.querySelector('main.sw-detail h1');
                if (params.has('author')) return document.querySelector('.cpp-profile, .uc-empty');
                if (params.has('item')) return document.querySelector('.uc-single, .uc-empty');
                if (params.has('feature')) return document.querySelector('.ed-banner, .ed-expired');
                return true;
            };
            while (!ready() && performance.now() < deadline) {
                await new Promise(r => setTimeout(r, 40));
            }
            await new Promise(r => setTimeout(r, 450));
        }"""
    )


def submit_click(page, control, path: str, method: str = "POST") -> None:
    with page.expect_response(lambda r: urlsplit(r.url).path == path and r.request.method == method) as info:
        control.click()
    assert info.value.ok, f"{method} {path} failed with {info.value.status}"


def set_switch_published(admin_page, published: bool, cached_name: str | None = None) -> str:
    """Use the real operator UI on /admin to unpublish or restore `switch`."""
    if "/admin" not in urlsplit(admin_page.url).path:
        admin_page.goto("/admin", wait_until="domcontentloaded")
        wait_hydrated(admin_page)
        login_btn = admin_page.get_by_role("button", name="以演示站长身份体验")
        profile_name = admin_page.locator(".ops-profile-name")
        expect(login_btn.or_(profile_name)).to_be_visible()
        if login_btn.is_visible():
            submit_click(admin_page, login_btn, "/api/login")
            expect(profile_name).to_have_text("演示站长")
        admin_page.locator('#ops-navigation a[href="#resources"]').click()
        expect(admin_page.get_by_role("table", name="资源", exact=True)).to_be_visible()
        search = admin_page.locator(".ops-grid-search input")
        with admin_page.expect_response("**/api/admin/resources?*q=switch*"):
            search.fill("switch")
    name = cached_name or admin_page.locator('.ops-grid-id a[href="/components/switch"] strong').inner_text()
    row = admin_page.locator("tbody tr").filter(has=admin_page.get_by_text(name, exact=True))
    action, reverse = ("上架", "下架") if published else ("下架", "上架")
    btn = row.get_by_role("button", name=action, exact=True)
    reverse_btn = row.get_by_role("button", name=reverse, exact=True)
    expect(btn.or_(reverse_btn)).to_be_visible()
    if btn.is_visible():
        btn.click()
        confirm = admin_page.get_by_role("button", name="确认" + action, exact=True)
        submit_click(admin_page, confirm, "/api/admin/resources", "PATCH")
        expect(reverse_btn).to_be_visible()
    return name


def spa_navigate(page, target_path: str, errors: list[str] | None = None) -> None:
    """Trigger client-side SPA navigation via History API + popstate (TanStack Router listener)."""
    page.evaluate(
        """(target) => {
            window.history.pushState({}, '', target);
            window.dispatchEvent(new PopStateEvent('popstate'));
        }""",
        target_path,
    )
    # Wait for the destination UI, never for the metadata we intend to check.
    # A slow route may still be rendering the previous valid card at 900 ms.
    ready = page.evaluate(
        """async () => {
            const deadline = performance.now() + 10000;
            const mounted = () => document.querySelector('main[data-not-found], main[data-unlisted], .uc-community .uc-empty');
            while (!mounted() && performance.now() < deadline)
                await new Promise(resolve => setTimeout(resolve, 40));
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return Boolean(mounted());
        }"""
    )
    if not ready and errors is not None:
        errors.append(f"invalid-resource UI did not settle on {target_path}")


def inspect_static_dir(static_dir: Path, expected_origin: str) -> dict:
    files = [
        "index.html",
        "en.html",
        "components.html",
        "en/components.html",
        "components/switch.html",
        "components/glass-sign-in.html",
        "components/21st.html",
        "sites.html",
        "inspiration.html",
        "inspiration/login.html",
        "community.html",
        "en/community.html",
        "docs/ai.html",
        "404.html",
        "en/404.html",
    ]
    pages = {}
    for rel in files:
        fp = static_dir / rel
        if not fp.is_file():
            pages[rel] = {"missing": True}
            continue
        html = fp.read_text(encoding="utf-8")
        head = parse_head_html(html)
        bad_origins = [o for o in head["head_origins"] if o != expected_origin and o != "https://schema.org"]
        pages[rel] = {"head": head, "unexpected_head_origins": bad_origins}
    return {"expected_origin": expected_origin, "pages": pages}


def find_local_chromium() -> str | None:
    """Locate an already-installed Playwright Chromium binary without network access."""
    roots: list[Path] = []
    env_dir = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if env_dir:
        roots.append(Path(env_dir))
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        roots.append(Path(local_app) / "ms-playwright")
    roots.append(Path.home() / ".cache" / "ms-playwright")
    for base in roots:
        if not base.is_dir():
            continue
        for pattern in (
            "chromium-*/chrome-win64/chrome.exe",
            "chromium-*/chrome-linux/chrome",
            "chromium-*/chrome-mac/Chromium.app/Contents/MacOS/Chromium",
            "chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe",
        ):
            matches = sorted(base.glob(pattern), reverse=True)
            if matches:
                return str(matches[0])
    return None


def launch_chromium(pw, origin: str):
    args = [
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--proxy-server=http://blocked.invalid",
        f"--proxy-bypass-list=<-loopback>;{origin}",
    ]
    try:
        return pw.chromium.launch(headless=True, args=args)
    except Exception:
        executable = find_local_chromium()
        if executable:
            return pw.chromium.launch(headless=True, executable_path=executable, args=args)
        for channel in ("chrome", "msedge"):
            try:
                return pw.chromium.launch(headless=True, channel=channel, args=args)
            except Exception:
                continue
        raise


CARD_FIELDS = (
    "description", "canonical", "og:url", "og:title", "og:description", "og:image",
    "og:image:alt", "og:locale", "og:site_name", "og:type",
    "twitter:title", "twitter:description", "twitter:image", "twitter:image:alt", "twitter:card",
)


def _has_noindex(robots_list: list[str], x_robots_tag: str = "") -> bool:
    # A crawler-specific directive such as "googlebot: noindex" is not a site-wide ban.
    values = list(robots_list or [])
    if x_robots_tag and not re.match(r"^\s*[\w-]+\s*:", x_robots_tag):
        values.append(x_robots_tag)
    return any("noindex" in re.split(r"[,\s]+", (value or "").lower()) for value in values)


def _noindex_evidence(page: dict) -> dict[str, bool]:
    headers = page["server"].get("x_robots_tag_values", [page["server"].get("x_robots_tag", "")])
    return {
        "raw_meta": _has_noindex((page["server"]["head"] or {}).get("robots", [])),
        "x_robots_tag": any(_has_noindex([], header) for header in headers),
        "desktop_meta": _has_noindex(page["desktop"]["dom"].get("robots", [])),
        "mobile_meta": _has_noindex(page["mobile"]["dom"].get("robots", [])),
    }


def _card(view: dict) -> dict:
    return {
        "title": view.get("documentTitle", view.get("title", "")),
        **{key: view.get(key, []) for key in CARD_FIELDS},
        "hreflangs": sorted(view.get("hreflangs", []), key=lambda row: (row["hreflang"], row["href"])),
    }


def build_page_comparison(srv: dict, d_resp, d_dom: dict, m_resp, m_dom: dict) -> dict:
    def view(head, status):
        return {
            **_card(head), "status": status, "robots": head.get("robots", []),
            "head_origins": head.get("head_origins", []),
        }

    def browser_view(dom, response):
        return {
            **view(dom, response.status if response else None),
            "overflow": bool(dom.get("overflow")), "unlisted": bool(dom.get("unlisted")),
            "not_found": bool(dom.get("notFound")),
        }

    raw = view(srv["head"] or {}, srv["status"])
    raw["x_robots_tag"] = srv.get("x_robots_tag", "")
    desktop = browser_view(d_dom, d_resp)
    mobile = browser_view(m_dom, m_resp)
    keys = ("title", *CARD_FIELDS, "hreflangs", "robots")
    return {
        "raw_html": raw,
        "desktop_1440": desktop,
        "mobile_390": mobile,
        "noindex_evidence": _noindex_evidence({"server": srv, "desktop": {"dom": d_dom}, "mobile": {"dom": m_dom}}),
        "changed_after_hydration": [key for key in keys if raw[key] != desktop[key] or raw[key] != mobile[key]],
        "desktop_mobile_match": all(desktop[key] == mobile[key] for key in keys),
    }


def _list_path(path: str) -> str:
    # Use the exact locale and listing route. Never admit an old resource query.
    match = re.fullmatch(r"((?:/(?:en|ko|ja|tr))?/(?:community|components|sites))(?:/[^/]+)?", urlsplit(path).path)
    return match[1] if match else ""


def _accepted_statuses(page: dict) -> list[int]:
    parts = urlsplit(page["path"])
    keys = parse_qs(parts.query)
    listing = _list_path(page["path"])
    permalink = parts.path == listing and (
        (listing.endswith("/community") and ("author" in keys or "item" in keys))
        or (listing.endswith("/sites") and "project" in keys)
    )
    if page.get("expect_noindex") and permalink:
        return [404, 200]  # A 200 must also pass the server, DOM and fallback-card checks below.
    return [page["expected_status"]]


def _generic_issues(view: dict, listing: dict | None, url: str) -> dict:
    """Compare with the public listing on this build, not an arbitrary query-less URL."""
    actual = _card(view)
    if not listing:
        return {"missing_reference": url}
    reference = _card(listing)
    differences = {key: value for key, value in actual.items() if value != reference[key]}
    if not actual["title"] or not actual["description"]:
        differences["incomplete_summary"] = True
    for key in ("canonical", "og:url"):
        if actual[key] != [url]:
            differences[key] = actual[key]
    return differences


def _default_art(url: str, origin: str) -> bool:
    return bool(re.fullmatch(re.escape(origin) + r"/(?:assets/crystal-1152-[\w-]+\.webp|apple-touch-icon\.png)", url))


def _transition_issues(
    before: dict, after: dict, target: str, listing: dict | None, origin: str, missing: bool,
    previous_target: dict | None = None,
) -> dict:
    issues = {}
    fallback_url = origin + _list_path(target)
    # An unpublished destination can retain its own old title as well as the
    # title of the page we navigated from. Use the captured published card.
    prior = (before, previous_target) if previous_target else (before,)
    old_titles = {
        title for view in prior
        for title in (view.get("documentTitle"), *view.get("titleTags", []),
                      *view.get("og:title", []), *view.get("twitter:title", []))
        if title
    }
    for key, values in (
        ("stale_title", [after.get("documentTitle"), *after.get("titleTags", [])]),
        ("stale_og_title", after.get("og:title", [])),
        ("stale_twitter_title", after.get("twitter:title", [])),
    ):
        retained = sorted(old_titles.intersection(values))
        if retained:
            issues[key] = retained

    old_images = {url for view in prior for field in ("og:image", "twitter:image") for url in view.get(field, [])}
    for field in ("og:image", "twitter:image"):
        retained = [url for url in after.get(field, []) if url in old_images and not _default_art(url, origin)]
        if retained:
            issues["stale_" + field.replace(":", "_")] = retained

    old_canon = {url for view in prior for field in ("canonical", "og:url") for url in view.get(field, [])}
    for field, name in (("canonical", "stale_canonical"), ("og:url", "stale_og_url")):
        retained = [url for url in after.get(field, []) if url in old_canon and url != fallback_url]
        if retained:
            issues[name] = retained

    if missing or after.get("notFound"):
        if not _has_noindex(after.get("robots", [])):
            issues["missing_noindex_after"] = after.get("robots", [])
        if after.get("notFound"):
            for field in ("canonical", "og:url", "og:image", "twitter:image", "hreflangs"):
                if after.get(field):
                    issues["not_found_" + field.replace(":", "_")] = after[field]
        else:
            if origin + target != fallback_url and origin + target in after.get("canonical", []):
                issues["invalid_target_canonical"] = after["canonical"]
            mismatch = _generic_issues(after, listing, fallback_url)
            if mismatch:
                issues["invalid_fallback"] = mismatch
    return issues


def _site_origins(origins: list[str]) -> list[str]:
    return sorted({o for o in (origins or []) if o and o != "https://schema.org"})


def collect_deviations(report: dict, expected_origin: str) -> list[dict]:
    """Collect observed site behavior deviations separately from script runtime errors."""
    deviations: list[dict] = []

    def add(category: str, scope: str, target: str, summary: str, details: dict) -> None:
        deviations.append(
            {
                "category": category,
                "scope": scope,
                "target": target,
                "summary": summary,
                "details": details,
            }
        )

    # 1) Static build checks
    static = report.get("static") or {}
    for rel, info in (static.get("pages") or {}).items():
        if info.get("missing"):
            add(
                "static_missing_file",
                "static",
                rel,
                f"静态构建产物缺失 {rel}",
                {"file": rel},
            )
            continue
        head = info.get("head") or {}
        bad_origins = info.get("unexpected_head_origins") or []
        site_origs = _site_origins(head.get("head_origins", []))
        if bad_origins or len(site_origs) > 1:
            add(
                "origin_mismatch",
                "static",
                rel,
                f"静态页 <head> 域名与 expected_origin({expected_origin}) 不符或混用: {site_origs}",
                {
                    "expected_origin": expected_origin,
                    "observed_origins": site_origs,
                    "unexpected_origins": bad_origins,
                    "mixed_origins": len(site_origs) > 1,
                },
            )
        dups = {
            k: head.get(k, [])
            for k in ("titles", "robots", *CARD_FIELDS)
            if len(head.get(k, [])) > 1
        }
        if dups:
            add(
                "duplicate_head_tags",
                "static",
                rel,
                f"静态页存在重复 <head> 标签: {', '.join(dups.keys())}",
                {"duplicates": dups},
            )

    # 2) Runtime page checks
    runtime = report.get("runtime") or {}
    listings = {
        page["path"]: page["server"]["head"] for page in runtime.get("pages", [])
        if page["path"] == _list_path(page["path"]) and page["server"]["status"] == 200
    }
    for page in runtime.get("pages") or []:
        path = page["path"]
        expected_status = page["expected_status"]
        srv_status = page["server"]["status"]
        d_status = page["desktop"]["status"]
        m_status = page["mobile"]["status"]

        allowed = _accepted_statuses(page)
        if srv_status not in allowed or d_status != srv_status or m_status != srv_status:
            add(
                "http_status_mismatch",
                "runtime_page",
                path,
                f"HTTP 状态应一致，允许 {allowed}，实际为 raw={srv_status}, desktop={d_status}, mobile={m_status}",
                {
                    "expected_status": expected_status,
                    "accepted_statuses": allowed,
                    "raw_html_status": srv_status,
                    "desktop_status": d_status,
                    "mobile_status": m_status,
                },
            )

        # Origin mismatch / mixed origins across raw HTML, desktop DOM, mobile DOM
        origin_views = {}
        mixed_views = []
        for view_name, obj in (
            ("raw_html", page["server"]["head"] or {}),
            ("desktop_1440", page["desktop"]["dom"] or {}),
            ("mobile_390", page["mobile"]["dom"] or {}),
        ):
            site_origs = _site_origins(obj.get("head_origins", []))
            bad = [o for o in site_origs if o != expected_origin]
            if bad or len(site_origs) > 1:
                origin_views[view_name] = {
                    "observed_origins": site_origs,
                    "unexpected_origins": bad,
                    "mixed_origins": len(site_origs) > 1,
                }
                if len(site_origs) > 1:
                    mixed_views.append(view_name)
        if origin_views:
            all_obs = sorted({o for v in origin_views.values() for o in v["observed_origins"]})
            mixed_note = f"（并在 {', '.join(mixed_views)} 同页混用多域名）" if mixed_views else ""
            add(
                "origin_mismatch",
                "runtime_page",
                path,
                f"实测域名与 expected_origin({expected_origin}) 不符{mixed_note}: {all_obs}",
                {"expected_origin": expected_origin, "views": origin_views},
            )

        # Duplicate <head> tags
        dup_views = {}
        for view_name, obj, title_key in (
            ("raw_html", page["server"]["head"] or {}, "titles"),
            ("desktop_1440", page["desktop"]["dom"] or {}, "titleTags"),
            ("mobile_390", page["mobile"]["dom"] or {}, "titleTags"),
        ):
            dups = {}
            for key in (title_key, "robots", *CARD_FIELDS):
                vals = obj.get(key, [])
                if len(vals) > 1:
                    dups[key] = vals
            if dups:
                dup_views[view_name] = dups
        if dup_views:
            keys_summary = sorted({k for d in dup_views.values() for k in d.keys()})
            add(
                "duplicate_head_tags",
                "runtime_page",
                path,
                f"页面存在重复 <head> 标签 ({', '.join(keys_summary)}) 于 {', '.join(dup_views.keys())}",
                {"views": dup_views},
            )

        # A true HTTP 404 stands on its own. An invalid query served with a
        # 200 must be blocked by the server AND by both hydrated documents.
        if page.get("expect_noindex") and srv_status == 200:
            evidence = _noindex_evidence(page)
            missing_parts = []
            if not (evidence["raw_meta"] or evidence["x_robots_tag"]):
                missing_parts.append("raw_html(meta 与 X-Robots-Tag 均缺失)")
            if not evidence["desktop_meta"]:
                missing_parts.append("desktop_1440 DOM")
            if not evidence["mobile_meta"]:
                missing_parts.append("mobile_390 DOM")
            if missing_parts:
                add(
                    "missing_expected_noindex", "runtime_page", path,
                    f"失效资源缺少预期 noindex: {', '.join(missing_parts)}",
                    {
                        "noindex_evidence": evidence,
                        "raw_html_robots": (page["server"]["head"] or {}).get("robots", []),
                        "x_robots_tag": page["server"].get("x_robots_tag", ""),
                        "desktop_1440_robots": page["desktop"]["dom"].get("robots", []),
                        "mobile_390_robots": page["mobile"]["dom"].get("robots", []),
                    },
                )
            listing_path = _list_path(path)
            differences = {}
            for view, current in (
                ("raw_html", page["server"]["head"] or {}),
                ("desktop_1440", page["desktop"]["dom"]),
                ("mobile_390", page["mobile"]["dom"]),
            ):
                mismatch = _generic_issues(current, listings.get(listing_path), expected_origin + listing_path)
                if mismatch:
                    differences[view] = mismatch
            if differences:
                add(
                    "invalid_fallback_summary", "runtime_page", path,
                    f"失效链接未使用 {listing_path} 的通用摘要: {', '.join(differences)}",
                    {"views": differences},
                )

    # 3) Check the destination as well as comparing with the previous page.
    for trans in runtime.get("spa_transitions") or []:
        target = trans["to"]
        issues = _transition_issues(
            trans["before"], trans["after"], target, listings.get(_list_path(target)),
            expected_origin, bool(trans.get("expect_noindex_after")),
        )
        if issues:
            add(
                "spa_stale_meta", "spa_transition", f"{trans['from']} -> {target}",
                f"{trans['scenario']}: {', '.join(issues)}",
                {"from": trans["from"], "to": target, "scenario": trans["scenario"], **issues},
            )

    # 4) The unpublished component must never keep either detail page's
    # canonical. Its public component-list fallback is allowed.
    unpub = runtime.get("unpublish_switch") or {}
    if unpub.get("server"):
        statuses = [unpub[key]["status"] for key in ("server", "desktop_direct", "mobile_direct")]
        if statuses != [404, 404, 404]:
            add("http_status_mismatch", "unpublish_switch", "/components/switch",
                f"下架后直访应返回 404，实际为 {statuses}", {"statuses": statuses})
    spa_unpub = unpub.get("spa_from_glass_sign_in") or {}
    after = spa_unpub.get("after") or {}
    if after:
        previous_target = next((
            page["desktop"]["dom"] for page in runtime.get("pages", [])
            if page["path"] == "/components/switch"
            and page["desktop"]["dom"].get("canonical") == [expected_origin + "/components/switch"]
        ), None)
        issues = _transition_issues(
            spa_unpub.get("before", {}), after, "/components/switch", listings.get("/components"),
            expected_origin, True, previous_target,
        )
        if not (after.get("unlisted") or after.get("notFound")):
            issues["missing_unlisted_state"] = True
        if issues:
            add(
                "spa_stale_meta", "unpublish_switch_spa",
                "/components/glass-sign-in -> /components/switch (unpublished)",
                "下架组件回退异常: " + ", ".join(issues),
                {
                    "documentTitle": after.get("documentTitle"),
                    "canonical": after.get("canonical", []),
                    "robots": after.get("robots", []),
                    "unlisted": after.get("unlisted"),
                    "notFound": after.get("notFound"),
                    **issues,
                },
            )

    return deviations


def run_runtime_audit(origin: str) -> dict:
    # Discover live demo creator, album, work with cover, and active feature from fixture APIs.
    community_works = http_get(origin, "/api/community")["raw_json"] or []
    discover = http_get(origin, "/api/discover")["raw_json"] or {}
    cover_work = next((w for w in community_works if w.get("picture")), None)
    if not cover_work:
        cover_work = community_works[0] if community_works else None
    creator_handle = None
    album_id = None
    for w in community_works:
        if w.get("credit") == "演示创作者" and w.get("creator"):
            creator_handle = w["creator"]
            break
    if not creator_handle and cover_work:
        creator_handle = cover_work.get("creator")
    if creator_handle:
        profile_data = http_get(origin, f"/api/creator?id={creator_handle}")["raw_json"] or {}
        albums = profile_data.get("albums") or []
        if albums:
            album_id = albums[0].get("id")
    feature = discover.get("feature") or {}
    feature_id = feature.get("id")

    missing_work = "sw-00000000000000000000"
    missing_author = "nonexistent-demo-author"
    missing_comp = "/components/nonexistent-demo-id"

    page_specs = [
        {"group": "首页", "role": "home-zh", "path": "/", "expected_status": 200},
        {"group": "首页", "role": "home-en", "path": "/en", "expected_status": 200},
        {"group": "组件", "role": "components-list", "path": "/components", "expected_status": 200},
        {"group": "组件", "role": "components-filtered", "path": "/components?q=button&page=2&sort=popular", "expected_status": 200},
        {"group": "组件", "role": "component-detail", "path": "/components/switch", "expected_status": 200},
        {"group": "组件", "role": "component-detail-query", "path": "/components/switch?from=gallery", "expected_status": 200},
        {"group": "组件", "role": "component-detail", "path": "/components/glass-sign-in", "expected_status": 200},
        {"group": "案例列表", "role": "sites-list", "path": "/sites", "expected_status": 200},
        {"group": "案例列表", "role": "sites-filtered-list", "path": "/sites?tab=featured&group=studio", "expected_status": 200},
        {"group": "案例详情", "role": "sites-detail-valid", "path": "/sites?project=site-tide", "expected_status": 200},
        {
            "group": "失效资源",
            "role": "sites-detail-missing",
            "path": "/sites?project=site-not-found",
            "expected_status": 404,
            "expect_noindex": True,
        },
        {"group": "灵感", "role": "inspiration-list", "path": "/inspiration", "expected_status": 200},
        {"group": "社区与作者", "role": "community-list", "path": "/community", "expected_status": 200},
    ]
    if creator_handle:
        page_specs.append({"group": "社区与作者", "role": "creator-profile", "path": f"/community?author={creator_handle}", "expected_status": 200})
    if creator_handle and album_id:
        page_specs.append(
            {"group": "社区与作者", "role": "creator-album", "path": f"/community?author={creator_handle}&album={album_id}", "expected_status": 200}
        )
    if cover_work:
        page_specs.append({"group": "社区与作者", "role": "community-work", "path": f"/community?item={cover_work['id']}", "expected_status": 200})
    if feature_id:
        page_specs.append({"group": "社区与作者", "role": "community-feature", "path": f"/community?tab=picks&feature={feature_id}", "expected_status": 200})
    page_specs.extend(
        [
            {"group": "失效资源", "role": "component-missing", "path": missing_comp, "expected_status": 404, "expect_noindex": True},
            {"group": "失效资源", "role": "community-work-missing", "path": f"/community?item={missing_work}", "expected_status": 404, "expect_noindex": True},
            {"group": "失效资源", "role": "creator-missing", "path": f"/community?author={missing_author}", "expected_status": 404, "expect_noindex": True},
            {"group": "失效资源", "role": "component-unlisted-badge", "path": "/components/badge", "expected_status": 404, "expect_noindex": True},
        ]
    )

    expected_4xx = {
        (missing_comp, 404),
        (f"/community?item={missing_work}", 404),
        (f"/api/community?item={missing_work}", 404),
        (f"/api/community?related={missing_work}", 404),
        (f"/community?author={missing_author}", 404),
        (f"/api/creator?id={missing_author}", 404),
        ("/sites?project=site-not-found", 404),
        ("/components/badge", 404),
        ("/components/switch", 404),
    }

    errors: list[str] = []
    results: list[dict] = []
    spa_transitions: list[dict] = []
    unpublish_audit: dict = {}

    with sync_playwright() as pw, launch_chromium(pw, origin) as browser:
        desktop_ctx = new_context(browser, origin, errors, expected_4xx, mobile=False)
        mobile_ctx = new_context(browser, origin, errors, expected_4xx, mobile=True)
        dpage = desktop_ctx.new_page()
        mpage = mobile_ctx.new_page()

        for spec in page_specs:
            path = spec["path"]
            srv = http_get(origin, path)
            d_resp = dpage.goto(path, wait_until="domcontentloaded")
            wait_hydrated(dpage)
            d_dom = extract_dom_head(dpage)

            m_resp = mpage.goto(path, wait_until="domcontentloaded")
            wait_hydrated(mpage)
            m_dom = extract_dom_head(mpage)

            if d_dom.get("overflow"):
                errors.append(
                    f"desktop 1440px horizontal overflow on {path} (scrollWidth={d_dom.get('scrollWidth')} > innerWidth={d_dom.get('innerWidth')})"
                )
            if m_dom.get("overflow"):
                errors.append(
                    f"mobile 390px horizontal overflow on {path} (scrollWidth={m_dom.get('scrollWidth')} > innerWidth={m_dom.get('innerWidth')})"
                )

            results.append(
                {
                    "group": spec["group"],
                    "role": spec.get("role", ""),
                    "path": path,
                    "expected_status": spec["expected_status"],
                    "accepted_statuses": _accepted_statuses(spec),
                    "expect_noindex": bool(spec.get("expect_noindex")),
                    "server": {
                        "status": srv["status"],
                        "x_robots_tag": srv["x_robots_tag"],
                        "x_robots_tag_values": srv["x_robots_tag_values"],
                        "head": srv["head"],
                    },
                    "desktop": {"status": d_resp.status if d_resp else None, "dom": d_dom},
                    "mobile": {"status": m_resp.status if m_resp else None, "dom": m_dom},
                    "comparison": build_page_comparison(srv, d_resp, d_dom, m_resp, m_dom),
                }
            )

        # --- SPA stale-meta transitions ---
        # 1) Valid work with cover -> SPA to nonexistent work (?item=sw-000...)
        if cover_work:
            tpage = desktop_ctx.new_page()
            tpage.goto(f"/community?item={cover_work['id']}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before = extract_dom_head(tpage)
            spa_navigate(tpage, f"/community?item={missing_work}", errors)
            after_missing_work = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效社区作品(含封面) -> SPA 切到不存在作品",
                    "from": f"/community?item={cover_work['id']}",
                    "to": f"/community?item={missing_work}",
                    "expect_noindex_after": True,
                    "before": before,
                    "after": after_missing_work,
                }
            )
            # 2) Valid work with cover -> SPA to nonexistent component (/components/nonexistent-demo-id)
            tpage.goto(f"/community?item={cover_work['id']}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before2 = extract_dom_head(tpage)
            spa_navigate(tpage, missing_comp, errors)
            after_missing_comp = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效社区作品(含封面) -> SPA 切到不存在组件路径",
                    "from": f"/community?item={cover_work['id']}",
                    "to": missing_comp,
                    "expect_noindex_after": True,
                    "before": before2,
                    "after": after_missing_comp,
                }
            )
            # 2b) Valid work with cover -> real header nav link click to /components (SPA Link)
            tpage.goto(f"/community?item={cover_work['id']}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before_nav = extract_dom_head(tpage)
            tpage.locator('header a[href="/components"]').first.click()
            tpage.wait_for_url(re.compile(r"/components(?:$|\?)"))
            tpage.wait_for_timeout(700)
            after_nav = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效社区作品(含封面) -> 点击顶栏导航 SPA 切到组件列表",
                    "from": f"/community?item={cover_work['id']}",
                    "to": "/components",
                    "before": before_nav,
                    "after": after_nav,
                }
            )
            tpage.close()

        # 3) Valid creator profile -> SPA to nonexistent author & to 404 component path
        if creator_handle:
            tpage = desktop_ctx.new_page()
            tpage.goto(f"/community?author={creator_handle}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before = extract_dom_head(tpage)
            spa_navigate(tpage, f"/community?author={missing_author}", errors)
            after = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效作者页 -> SPA 切到不存在作者",
                    "from": f"/community?author={creator_handle}",
                    "to": f"/community?author={missing_author}",
                    "expect_noindex_after": True,
                    "before": before,
                    "after": after,
                }
            )
            tpage.goto(f"/community?author={creator_handle}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before_a404 = extract_dom_head(tpage)
            spa_navigate(tpage, missing_comp, errors)
            after_a404 = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效作者页 -> SPA 切到不存在组件路径",
                    "from": f"/community?author={creator_handle}",
                    "to": missing_comp,
                    "expect_noindex_after": True,
                    "before": before_a404,
                    "after": after_a404,
                }
            )
            tpage.close()

        # 3b) Valid feature (with og:image poster) -> SPA to nonexistent component path
        if feature_id:
            tpage = desktop_ctx.new_page()
            tpage.goto(f"/community?tab=picks&feature={feature_id}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before_f = extract_dom_head(tpage)
            spa_navigate(tpage, missing_comp, errors)
            after_f = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效专题页(含封面海报) -> SPA 切到不存在组件路径",
                    "from": f"/community?tab=picks&feature={feature_id}",
                    "to": missing_comp,
                    "expect_noindex_after": True,
                    "before": before_f,
                    "after": after_f,
                }
            )
            tpage.close()

        # 4) Valid component (/components/switch) -> SPA to nonexistent component
        tpage = desktop_ctx.new_page()
        tpage.goto("/components/switch", wait_until="domcontentloaded")
        wait_hydrated(tpage)
        before = extract_dom_head(tpage)
        spa_navigate(tpage, missing_comp, errors)
        after = extract_dom_head(tpage)
        spa_transitions.append(
            {
                "scenario": "有效组件详情 -> SPA 切到不存在组件路径",
                "from": "/components/switch",
                "to": missing_comp,
                "expect_noindex_after": True,
                "before": before,
                "after": after,
            }
        )
        tpage.close()

        # A project and an unavailable permalink share the same route.
        dpage.goto("/sites?project=site-tide", wait_until="domcontentloaded")
        wait_hydrated(dpage)
        before_site = extract_dom_head(dpage)
        spa_navigate(dpage, "/sites?project=site-not-found", errors)
        spa_transitions.append({
            "scenario": "有效网站案例 -> SPA 切到不存在案例",
            "from": "/sites?project=site-tide",
            "to": "/sites?project=site-not-found",
            "expect_noindex_after": True,
            "before": before_site,
            "after": extract_dom_head(dpage),
        })

        # 5) Unpublish `switch` via /admin, then verify server 404, browser direct visit (desktop+mobile),
        #    and SPA visit from an existing active session (/components/glass-sign-in -> SPA /components/switch)
        admin_ctx = new_context(browser, origin, errors, expected_4xx, mobile=False)
        admin_page = admin_ctx.new_page()
        switch_name: str | None = None
        try:
            switch_name = set_switch_published(admin_page, False)

            srv_unpub = http_get(origin, "/components/switch")

            d_resp = dpage.goto("/components/switch", wait_until="domcontentloaded")
            wait_hydrated(dpage)
            d_unpub = extract_dom_head(dpage)

            m_resp = mpage.goto("/components/switch", wait_until="domcontentloaded")
            wait_hydrated(mpage)
            m_unpub = extract_dom_head(mpage)

            # SPA navigation to unpublished `/components/switch` after fresh /api/publication load
            spa_page = desktop_ctx.new_page()
            with spa_page.expect_response("/api/publication"):
                spa_page.goto("/components/glass-sign-in", wait_until="domcontentloaded")
            wait_hydrated(spa_page)
            spa_before = extract_dom_head(spa_page)
            spa_navigate(spa_page, "/components/switch", errors)
            spa_after = extract_dom_head(spa_page)
            spa_page.close()

            unpublish_audit = {
                "server": {
                    "status": srv_unpub["status"],
                    "x_robots_tag": srv_unpub["x_robots_tag"],
                    "head": srv_unpub["head"],
                },
                "desktop_direct": {"status": d_resp.status if d_resp else None, "dom": d_unpub},
                "mobile_direct": {"status": m_resp.status if m_resp else None, "dom": m_unpub},
                "spa_from_glass_sign_in": {"before": spa_before, "after": spa_after},
            }
        finally:
            if switch_name:
                set_switch_published(admin_page, True, cached_name=switch_name)
            admin_ctx.close()

        desktop_ctx.close()
        mobile_ctx.close()

    return {
        "origin": origin,
        "discovered": {
            "cover_work": {
                "id": cover_work["id"],
                "title": cover_work["title"],
                "credit": cover_work["credit"],
                "picture": cover_work.get("picture"),
            }
            if cover_work
            else None,
            "creator_handle": creator_handle,
            "album_id": album_id,
            "feature_id": feature_id,
        },
        "pages": results,
        "spa_transitions": spa_transitions,
        "unpublish_switch": unpublish_audit,
        "runtime_errors": errors,
    }


def _fmt_list(values: list[str]) -> str:
    return ", ".join(values) if values else "(empty)"


def print_observation_summary(report: dict) -> None:
    rt = report["runtime"]
    summary = report["summary"]
    deviations = report["deviations"]
    print("=== Share Metadata Observation Report (观察报告) ===")
    print(f"Runtime origin: {rt['origin']}")
    print(f"Expected origin: {report['expected_origin']}")
    print(f"Pages audited: {summary['pages_audited']}, SPA transitions: {summary['spa_transitions']}")

    sites_rows = report.get("sites_comparison") or []
    if sites_rows:
        print("\n--- /sites Raw HTML vs Browser DOM (1440px / 390px) ---")
        for row in sites_rows:
            cmp = row["comparison"]
            raw = cmp["raw_html"]
            d = cmp["desktop_1440"]
            m = cmp["mobile_390"]
            print(f"  {row['path']} [{row['group']} | accepted_statuses={row['accepted_statuses']}]")
            print(
                f"    raw_html    : status={raw['status']} title={raw['title']!r} "
                f"canonical={_fmt_list(raw['canonical'])} og:url={_fmt_list(raw['og:url'])} "
                f"og:title={_fmt_list(raw['og:title'])} robots={_fmt_list(raw['robots'])}"
            )
            print(
                f"    desktop_1440: status={d['status']} title={d['title']!r} "
                f"canonical={_fmt_list(d['canonical'])} og:url={_fmt_list(d['og:url'])} "
                f"og:title={_fmt_list(d['og:title'])} robots={_fmt_list(d['robots'])} overflow={d['overflow']}"
            )
            print(
                f"    mobile_390  : status={m['status']} title={m['title']!r} "
                f"canonical={_fmt_list(m['canonical'])} og:url={_fmt_list(m['og:url'])} "
                f"og:title={_fmt_list(m['og:title'])} robots={_fmt_list(m['robots'])} overflow={m['overflow']}"
            )
            if cmp["changed_after_hydration"]:
                print(f"    diff(raw->dom): {', '.join(cmp['changed_after_hydration'])}")

    print("\n--- Invalid links: noindex evidence (HTTP header / HTML meta / rendered DOM) ---")
    for page in rt["pages"]:
        if page.get("expect_noindex"):
            evidence = _noindex_evidence(page)
            print(
                f"  {page['path']} HTTP={page['server']['status']} "
                f"X-Robots-Tag={evidence['x_robots_tag']} raw_meta={evidence['raw_meta']} "
                f"desktop_meta={evidence['desktop_meta']} mobile_meta={evidence['mobile_meta']}"
            )

    print(f"\n--- Runtime Errors ({len(rt['runtime_errors'])}) ---")
    if not rt["runtime_errors"]:
        print("  (none)")
    for err in rt["runtime_errors"]:
        print("  ERROR:", err)

    print(f"\n--- Observed Site Deviations ({len(deviations)}) ---")
    if not deviations:
        print("  (none)")
    else:
        for cat, items in report["deviations_by_category"].items():
            print(f"  [{cat}] ({len(items)})")
            for item in items:
                print(f"    - {item['target']}: {item['summary']}")

    note = "non-zero deviations listed above" if deviations else "no deviations observed"
    print(
        f"\nOBSERVATION COMPLETE: runtime_errors={summary['runtime_errors']}, "
        f"observed_deviations={summary['observed_deviations']} ({note})"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--static-dir", type=Path, help="Optional built static directory to inspect")
    parser.add_argument("--expected-origin", default="https://swan.example.com")
    parser.add_argument("--json", action="store_true", help="Emit full JSON report to stdout")
    parser.add_argument("--out", type=Path, help="Optional path to write full JSON report")
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit with non-zero status when observed site deviations exist (default observation mode exits 0 if runtime_errors==0)",
    )
    args = parser.parse_args()

    report: dict = {
        "report_type": "observation_report",
        "expected_origin": args.expected_origin,
    }
    if args.static_dir:
        report["static"] = inspect_static_dir(args.static_dir.resolve(), args.expected_origin)

    with fixture() as origin:
        report["runtime"] = run_runtime_audit(origin)

    deviations = collect_deviations(report, args.expected_origin)
    by_category: dict[str, list[dict]] = {}
    for item in deviations:
        by_category.setdefault(item["category"], []).append(item)

    rt = report["runtime"]
    report["sites_comparison"] = [
        {
            "group": p["group"],
            "role": p["role"],
            "path": p["path"],
            "expected_status": p["expected_status"],
            "accepted_statuses": _accepted_statuses(p),
            "comparison": p["comparison"],
        }
        for p in rt["pages"]
        if p["path"].startswith("/sites")
    ]
    report["deviations"] = deviations
    report["deviations_by_category"] = by_category
    report["summary"] = {
        "report_type": "observation_report",
        "pages_audited": len(rt["pages"]),
        "spa_transitions": len(rt["spa_transitions"]),
        "runtime_errors": len(rt["runtime_errors"]),
        "observed_deviations": len(deviations),
        "deviation_counts": {k: len(v) for k, v in by_category.items()},
        "strict_mode": bool(args.strict),
    }

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_observation_summary(report)

    if rt["runtime_errors"]:
        sys.exit(1)
    if args.strict and deviations:
        sys.exit(2)


if __name__ == "__main__":
    main()
