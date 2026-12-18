"""Verify share metadata, canonical/hreflang consistency, and stale-meta prevention.

Runs against the isolated local site fixture (backend/tools/fixture/run.mjs --site)
with zero external network access. Optionally inspects a static build directory as well.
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
from urllib.parse import urlsplit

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
        "twitter:image": meta_all("name", "twitter:image"),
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
                'twitter:image': metaAll('name', 'twitter:image'),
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
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as err:
        status = err.code
        headers = {k.lower(): v for k, v in err.headers.items()}
        body = err.read().decode("utf-8", "replace")
    parsed = parse_head_html(body) if "text/html" in headers.get("content-type", "") else {}
    return {
        "path": path,
        "status": status,
        "content_type": headers.get("content-type", ""),
        "x_swan_handler": headers.get("x-swan-handler", ""),
        "x_robots_tag": headers.get("x-robots-tag", ""),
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
            while (window.$_TSR && performance.now() < deadline) {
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


def spa_navigate(page, target_path: str) -> None:
    """Trigger client-side SPA navigation via History API + popstate (TanStack Router listener)."""
    page.evaluate(
        """(target) => {
            window.history.pushState({}, '', target);
            window.dispatchEvent(new PopStateEvent('popstate'));
        }""",
        target_path,
    )
    page.wait_for_timeout(900)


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
        {"group": "首页", "path": "/", "expected_status": 200},
        {"group": "首页", "path": "/en", "expected_status": 200},
        {"group": "组件", "path": "/components", "expected_status": 200},
        {"group": "组件", "path": "/components?q=button&page=2&sort=popular", "expected_status": 200},
        {"group": "组件", "path": "/components/switch", "expected_status": 200},
        {"group": "组件", "path": "/components/switch?from=gallery", "expected_status": 200},
        {"group": "组件", "path": "/components/glass-sign-in", "expected_status": 200},
        {"group": "案例", "path": "/sites", "expected_status": 200},
        {"group": "案例", "path": "/sites?tab=featured&group=studio", "expected_status": 200},
        {"group": "灵感", "path": "/inspiration", "expected_status": 200},
        {"group": "社区与作者", "path": "/community", "expected_status": 200},
    ]
    if creator_handle:
        page_specs.append({"group": "社区与作者", "path": f"/community?author={creator_handle}", "expected_status": 200})
    if creator_handle and album_id:
        page_specs.append(
            {"group": "社区与作者", "path": f"/community?author={creator_handle}&album={album_id}", "expected_status": 200}
        )
    if cover_work:
        page_specs.append({"group": "社区与作者", "path": f"/community?item={cover_work['id']}", "expected_status": 200})
    if feature_id:
        page_specs.append({"group": "社区与作者", "path": f"/community?tab=picks&feature={feature_id}", "expected_status": 200})
    page_specs.extend(
        [
            {"group": "失效资源", "path": missing_comp, "expected_status": 404},
            {"group": "失效资源", "path": f"/community?item={missing_work}", "expected_status": 404},
            {"group": "失效资源", "path": f"/community?author={missing_author}", "expected_status": 200},
            {"group": "失效资源", "path": "/components/badge", "expected_status": 404},
        ]
    )

    expected_4xx = {
        (missing_comp, 404),
        (f"/community?item={missing_work}", 404),
        (f"/api/community?item={missing_work}", 404),
        (f"/api/community?related={missing_work}", 404),
        (f"/api/creator?id={missing_author}", 404),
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

            results.append(
                {
                    "group": spec["group"],
                    "path": path,
                    "expected_status": spec["expected_status"],
                    "server": {
                        "status": srv["status"],
                        "x_robots_tag": srv["x_robots_tag"],
                        "head": srv["head"],
                    },
                    "desktop": {"status": d_resp.status if d_resp else None, "dom": d_dom},
                    "mobile": {"status": m_resp.status if m_resp else None, "dom": m_dom},
                }
            )

        # --- SPA stale-meta transitions ---
        # 1) Valid work with cover -> SPA to nonexistent work (?item=sw-000...)
        if cover_work:
            tpage = desktop_ctx.new_page()
            tpage.goto(f"/community?item={cover_work['id']}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before = extract_dom_head(tpage)
            spa_navigate(tpage, f"/community?item={missing_work}")
            after_missing_work = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效社区作品(含封面) -> SPA 切到不存在作品",
                    "from": f"/community?item={cover_work['id']}",
                    "to": f"/community?item={missing_work}",
                    "before": before,
                    "after": after_missing_work,
                }
            )
            # 2) Valid work with cover -> SPA to nonexistent component (/components/nonexistent-demo-id)
            tpage.goto(f"/community?item={cover_work['id']}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before2 = extract_dom_head(tpage)
            spa_navigate(tpage, missing_comp)
            after_missing_comp = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效社区作品(含封面) -> SPA 切到不存在组件路径",
                    "from": f"/community?item={cover_work['id']}",
                    "to": missing_comp,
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
            spa_navigate(tpage, f"/community?author={missing_author}")
            after = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效作者页 -> SPA 切到不存在作者",
                    "from": f"/community?author={creator_handle}",
                    "to": f"/community?author={missing_author}",
                    "before": before,
                    "after": after,
                }
            )
            tpage.goto(f"/community?author={creator_handle}", wait_until="domcontentloaded")
            wait_hydrated(tpage)
            before_a404 = extract_dom_head(tpage)
            spa_navigate(tpage, missing_comp)
            after_a404 = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效作者页 -> SPA 切到不存在组件路径",
                    "from": f"/community?author={creator_handle}",
                    "to": missing_comp,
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
            spa_navigate(tpage, missing_comp)
            after_f = extract_dom_head(tpage)
            spa_transitions.append(
                {
                    "scenario": "有效专题页(含封面海报) -> SPA 切到不存在组件路径",
                    "from": f"/community?tab=picks&feature={feature_id}",
                    "to": missing_comp,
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
        spa_navigate(tpage, missing_comp)
        after = extract_dom_head(tpage)
        spa_transitions.append(
            {
                "scenario": "有效组件详情 -> SPA 切到不存在组件路径",
                "from": "/components/switch",
                "to": missing_comp,
                "before": before,
                "after": after,
            }
        )
        tpage.close()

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
            spa_navigate(spa_page, "/components/switch")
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


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--static-dir", type=Path, help="Optional built static directory to inspect")
    parser.add_argument("--expected-origin", default="https://swan.example.com")
    parser.add_argument("--json", action="store_true", help="Emit full JSON report to stdout")
    parser.add_argument("--out", type=Path, help="Optional path to write full JSON report")
    args = parser.parse_args()

    report: dict = {}
    if args.static_dir:
        report["static"] = inspect_static_dir(args.static_dir.resolve(), args.expected_origin)

    with fixture() as origin:
        report["runtime"] = run_runtime_audit(origin)

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        rt = report["runtime"]
        print(f"Runtime origin: {rt['origin']}")
        print(f"Pages audited: {len(rt['pages'])}, SPA transitions: {len(rt['spa_transitions'])}")
        print(f"Runtime errors: {len(rt['runtime_errors'])}")
        for err in rt["runtime_errors"]:
            print("  ERROR:", err)

    if report["runtime"]["runtime_errors"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
