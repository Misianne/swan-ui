"""Independent Playwright verification for password recovery, old-tab session expiry,
one-time recovery codes, state cleanup on back/switch, and 390px keyboard UX.

Uses only the disposable local fixture started by this script and synthetic demo
accounts with simulated delivery. Never logs passwords, codes, tokens, cookies,
or full email addresses. Masks sensitive DOM regions before saving screenshots.
"""
import argparse
from contextlib import contextmanager
import importlib.util
import os
import re
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parents[2]


def load_browser_helper():
    spec = importlib.util.spec_from_file_location("swan_verify_browser", SCRIPT_DIR / "verify-browser.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


HELPER = load_browser_helper()


def mask_email(address: str) -> str:
    local, _, domain = address.partition("@")
    return f"{local[:3]}***@{domain}" if domain else "***"


def create_page(browser, origin, errors, *, allowed_status=None, mobile=False, dark=False):
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="reduce",
        viewport={"width": 390, "height": 844} if mobile else {"width": 1440, "height": 960},
        is_mobile=mobile,
        has_touch=mobile,
        color_scheme="dark" if dark else "light",
    )
    context.set_default_timeout(15000)
    allowed = allowed_status if allowed_status is not None else set()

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
        if response.status >= 400 and (path, response.status) not in allowed:
            errors.append(f"unexpected {response.status} on {path} ({response.request.resource_type})")

    def browser_error(event):
        react = re.search(r"Minified React error #([0-9]+)", event.error.message)
        name = event.error.name
        label = name if re.fullmatch("[a-zA-Z]{1,32}", name) else "error"
        errors.append("React #" + react[1] if react else "browser " + label)

    context.add_init_script("""if (globalThis.ServiceWorkerContainer) {
        Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
            value: async () => { throw new Error("Service workers disabled for the local fixture") }
        })
    }""")
    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.route("**/*", local_only)
    context.route_web_socket("**/*", block_socket)
    context.on("response", response_status)
    context.on("weberror", browser_error)
    return context, context.new_page()


def open_page(page, path, status=200):
    current_path = urlsplit(page.url).path if page.url and page.url != "about:blank" else ""
    target = urlsplit(path)
    same_doc_hash = bool(target.fragment) and current_path == target.path and urlsplit(page.url).query == target.query
    response = page.goto(path, wait_until="domcontentloaded")
    if same_doc_hash and response is None:
        return
    assert response and response.status == status, f"{path} returned {response.status if response else None}"
    assert response.header_value("x-swan-handler") == "node", f"{path} not served by node"


def check_no_overflow(page, label):
    metrics = page.evaluate("""() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        theme: document.documentElement.getAttribute('data-theme') || ''
    })""")
    assert metrics["scrollWidth"] <= metrics["innerWidth"] + 1, (
        f"horizontal overflow at {label}: scrollWidth={metrics['scrollWidth']} innerWidth={metrics['innerWidth']}"
    )
    return metrics


def redacted_screenshot(page, destination: Path, sensitive_literals=()):
    """Mask inputs, codes, emails, and account identifiers before taking a screenshot."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    literals = [s for s in sensitive_literals if isinstance(s, str) and len(s) >= 3]
    page.evaluate("""(literals) => {
        const coverContainer = (container, label) => {
            if (!container || container.querySelector(':scope > [data-swan-redacted-overlay="1"]')) return;
            const rect = container.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) return;
            const cs = getComputedStyle(container);
            if (cs.position === 'static') {
                container.dataset.swanOrigPos = container.style.position || '';
                container.style.position = 'relative';
            }
            const box = document.createElement('div');
            box.dataset.swanRedactedOverlay = '1';
            box.textContent = label;
            Object.assign(box.style, {
                position: 'absolute',
                inset: '0',
                background: '#1f2937',
                color: '#f9fafb',
                fontFamily: 'monospace',
                fontSize: '11px',
                fontWeight: '600',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '8px',
                zIndex: '9999',
                pointerEvents: 'none',
                letterSpacing: '0.04em',
            });
            container.appendChild(box);
        };

        // Mask sensitive inputs (username, email, password, code, recovery key) and hide raw characters/dots.
        document.querySelectorAll('input').forEach(input => {
            const type = (input.type || '').toLowerCase();
            const name = (input.name || '').toLowerCase();
            const ac = (input.autocomplete || '').toLowerCase();
            const hasVal = Boolean(input.value);
            if (hasVal && (type === 'password' || type === 'email' || name === 'username' || name === 'name'
                || name === 'code' || name === 'again' || name === 'next' || name === 'confirm'
                || ac.includes('password') || ac.includes('email') || ac.includes('username')
                || ac.includes('one-time-code'))) {
                input.dataset.swanOrigColor = input.style.color || '';
                input.style.color = 'transparent';
                coverContainer(input.closest('[data-glass-host]') || input.parentElement, '[REDACTED INPUT]');
            }
        });

        // Mask recovery codes, demo inbox codes, pending cancel tokens, account headers & avatar badges.
        document.querySelectorAll('.sc-keys code, .sc-issued code, .sp-token, .ws-me h1, .ws-me > span:first-child, .ws-user, .ops-profile-name').forEach(el => {
            coverContainer(el, '[REDACTED]');
        });

        // Mask demo mail delivery status banners containing 6-digit codes or emails.
        document.querySelectorAll('[role="status"], .sp-row p').forEach(el => {
            const text = el.textContent || '';
            if (/\\b\\d{6}\\b/.test(text) || text.includes('@example.invalid') || literals.some(s => text.includes(s))) {
                coverContainer(el, '[REDACTED ACCOUNT/CODE]');
            }
        });
    }""", literals)
    try:
        page.screenshot(path=str(destination), animations="disabled")
    finally:
        page.evaluate("""() => {
            document.querySelectorAll('[data-swan-redacted-overlay="1"]').forEach(el => el.remove());
            document.querySelectorAll('[data-swan-orig-pos]').forEach(el => {
                el.style.position = el.dataset.swanOrigPos;
                delete el.dataset.swanOrigPos;
            });
            document.querySelectorAll('input[data-swan-orig-color]').forEach(input => {
                input.style.color = input.dataset.swanOrigColor;
                delete input.dataset.swanOrigColor;
            });
        }""")


def open_sign_in_dialog(page):
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/publication" and r.request.method == "GET"):
        open_page(page, "/")
    btn = page.get_by_role("button", name="登录", exact=True)
    expect(btn).to_be_visible()
    btn.click()
    dialog = page.locator(".swan-sign-in")
    expect(dialog).to_be_visible()
    return dialog


def owner_enable_registration(browser, origin, errors):
    ctx, admin = create_page(browser, origin, errors)
    try:
        open_page(admin, "/admin")
        with admin.expect_response(lambda r: urlsplit(r.url).path == "/api/login" and r.request.method == "POST") as login_r:
            admin.get_by_role("button", name="以演示站长身份体验").click()
        assert login_r.value.status == 200
        expect(admin.locator(".ops-profile-name")).to_have_text("演示站长")

        admin.locator('#ops-navigation a[href="#settings"]').click()
        expect(admin.locator(".ops-config")).to_be_visible()
        reg_switch = admin.get_by_role("switch", name="开放新用户注册")
        expect(reg_switch).to_be_visible()
        if reg_switch.get_attribute("aria-checked") != "true":
            reg_switch.click()
            with admin.expect_response(lambda r: urlsplit(r.url).path == "/api/admin/settings" and r.request.method == "PATCH") as save_r:
                admin.get_by_role("button", name="保存配置", exact=True).click()
            assert save_r.value.status == 200, f"enable registration failed: {save_r.value.status}"
    finally:
        ctx.close()


def register_synthetic_user(page, username: str, password: str):
    dialog = open_sign_in_dialog(page)
    dialog.get_by_role("button", name="注册账号", exact=True).click()
    dialog.locator('input[name="username"]').fill(username)
    dialog.locator('input[name="password"]').fill(password)
    dialog.locator('input[name="privacy"]').check()
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST") as resp:
        dialog.get_by_role("button", name="注册并登录", exact=True).click()
    assert resp.value.status == 200, f"register failed with status {resp.value.status}"
    expect(page).to_have_url(re.compile(r"/dashboard"))
    expect(page.locator(".ws-me h1")).to_be_visible()


def login_via_dialog(page, username: str, password: str, expect_ok: bool = True):
    dialog = open_sign_in_dialog(page)
    dialog.locator('input[name="username"]').fill(username)
    dialog.locator('input[name="password"]').fill(password)
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/login" and r.request.method == "POST") as resp:
        dialog.get_by_role("button", name="登录", exact=True).click()
    status = resp.value.status
    if expect_ok:
        assert status == 200, f"expected login 200, got {status}"
        expect(page).to_have_url(re.compile(r"/dashboard"))
        expect(page.locator(".ws-me h1")).to_be_visible()
    else:
        assert status == 401, f"expected login 401, got {status}"
        err = dialog.locator(".swan-sign-in-error")
        expect(err).to_be_visible()
        return err.inner_text().strip()
    return None


def bind_email_in_security(page, email: str, password: str):
    open_page(page, "/dashboard#security")
    verify_btn = page.get_by_role("button", name="验证邮箱", exact=True)
    expect(verify_btn).to_be_visible()
    verify_btn.click()
    dialog = page.locator(".uc-dialog")
    expect(dialog).to_be_visible()
    dialog.locator('input[type="email"]').fill(email)
    dialog.locator('input[name="password"]').fill(password)
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/account" and r.request.method == "POST") as resp:
        dialog.get_by_role("button", name="发送验证码", exact=True).click()
    assert resp.value.status == 200, f"bindCode failed with status {resp.value.status}"
    status_el = dialog.locator('[role="status"]')
    expect(status_el).to_be_visible()
    match = re.search(r"(\d{6})", status_el.inner_text())
    assert match, "demo bind verification code not shown in simulated delivery status"
    code = match.group(1)
    dialog.locator('input[name="code"]').fill(code)
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/account" and r.request.method == "POST") as bind_resp:
        dialog.get_by_role("button", name="验证邮箱", exact=True).click()
    assert bind_resp.value.status == 200, f"bind failed with status {bind_resp.value.status}"
    expect(dialog).to_have_count(0)
    expect(page.locator(".sp-settings")).to_contain_text("已验证")


def generate_recovery_key(page, password: str) -> str:
    open_page(page, "/dashboard#security")
    trigger = page.locator(".sc-keys").get_by_role("button", name=re.compile(r"^(生成恢复码|管理恢复码)$"))
    expect(trigger).to_be_visible()
    trigger.click()
    dialog = page.locator(".uc-dialog")
    expect(dialog).to_be_visible()
    dialog.locator('input[name="password"]').fill(password)
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/account" and r.request.method == "POST") as resp:
        dialog.get_by_role("button", name=re.compile(r"^(生成恢复码|重新生成)$")).click()
    assert resp.value.status == 200, f"recoveryKey failed with status {resp.value.status}"
    code_el = dialog.locator(".sc-issued code")
    expect(code_el).to_be_visible()
    key = code_el.inner_text().strip()
    assert re.fullmatch(r"(?:[A-Z2-9]{4}-){5}[A-Z2-9]{4}", key), "unexpected recovery key format"
    dialog.get_by_role("button", name="我已保存", exact=True).click()
    expect(dialog).to_have_count(0)
    return key


def setup_workspace_fixtures(page):
    """Bookmark 'switch', create a project board with 'switch', and set initial profile nickname."""
    # 1. Bookmark 'switch' on /components so /dashboard#saved has a card.
    open_page(page, "/components")
    bookmark = page.locator('article[data-id="switch"] .sw-caption button[aria-pressed]')
    expect(bookmark).to_be_visible()
    if bookmark.get_attribute("aria-pressed") != "true":
        with page.expect_response(lambda r: urlsplit(r.url).path == "/api/state" and r.request.method == "PATCH") as resp:
            bookmark.click()
        assert resp.value.status == 200, f"bookmark setup failed: {resp.value.status}"
        expect(bookmark).to_have_attribute("aria-pressed", "true")

    # 2. Create a project board and add 'switch' so an item note can be edited.
    open_page(page, "/dashboard#boards")
    new_btn = page.get_by_role("button", name="新建项目板", exact=True)
    expect(new_btn).to_be_visible()
    new_btn.click()
    dialog = page.locator(".uc-dialog")
    expect(dialog).to_be_visible()
    dialog.locator('input[required]').fill("恢复验收板")
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/boards" and r.request.method == "POST") as resp:
        dialog.get_by_role("button", name="创建项目板", exact=True).click()
    assert resp.value.status == 200, f"create board failed: {resp.value.status}"
    expect(page.locator(".pb-editor")).to_be_visible()

    add_btn = page.get_by_role("button", name="添加资源", exact=True)
    expect(add_btn).to_be_visible()
    add_btn.click()
    cat_dialog = page.locator(".uc-dialog")
    expect(cat_dialog).to_be_visible()
    add_item_btn = cat_dialog.get_by_role("button", name=re.compile(r"加入项目板|添加")).first
    expect(add_item_btn).to_be_visible()
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/boards" and r.request.method == "POST") as add_resp:
        add_item_btn.click()
    assert add_resp.value.status == 200, f"add item failed: {add_resp.value.status}"
    cat_dialog.get_by_role("button", name=re.compile(r"完成|关闭")).first.click()
    expect(page.locator(".pb-item")).to_have_count(1)

    # 3. Initialize profile nickname.
    open_page(page, "/dashboard#profile")
    nick = page.locator('input[name="nickname"]')
    expect(nick).to_be_visible()
    nick.fill("验收合成作者")
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/network" and r.request.method == "POST") as prof_resp:
        page.get_by_role("button", name="保存更改", exact=True).click()
    assert prof_resp.value.status == 200, f"profile init failed: {prof_resp.value.status}"
    expect(page.locator('.cpg-overview [role="status"]')).to_contain_text("已保存")


def owner_authorize_recovery(browser, origin, errors, target_username: str):
    ctx, admin = create_page(browser, origin, errors)
    try:
        open_page(admin, "/admin")
        with admin.expect_response(lambda r: urlsplit(r.url).path == "/api/login" and r.request.method == "POST") as login_r:
            admin.get_by_role("button", name="以演示站长身份体验").click()
        assert login_r.value.status == 200
        expect(admin.locator(".ops-profile-name")).to_have_text("演示站长")

        admin.locator('#ops-navigation a[href="#users"]').click()
        search = admin.locator(".ops-grid-search input")
        expect(search).to_be_visible()
        with admin.expect_response(lambda r: urlsplit(r.url).path == "/api/admin/users" and "q=" in r.url):
            search.fill(target_username)

        user_btn = admin.get_by_role("button", name=f"查看用户 {target_username}", exact=True)
        expect(user_btn).to_be_visible()
        user_btn.click()

        modal = admin.locator(".ma-card")
        expect(modal).to_be_visible()
        modal.get_by_role("radio", name="安全", exact=True).click()
        auth_btn = modal.get_by_role("button", name="批准恢复码验证", exact=True)
        expect(auth_btn).to_be_visible()
        auth_btn.click()

        modal.locator('input[type="checkbox"]').check()
        with admin.expect_response(lambda r: urlsplit(r.url).path == "/api/admin/member" and r.request.method == "PATCH") as auth_r:
            modal.get_by_role("button", name="确认批准恢复码验证", exact=True).click()
        assert auth_r.value.status == 200, f"owner authorize failed: {auth_r.value.status}"
        expect(modal.locator('[role="status"]')).to_contain_text("已开放验证")
    finally:
        ctx.close()


def check_focus_ring_visible(page):
    return page.evaluate("""() => {
        const el = document.activeElement;
        if (!el || el === document.body) return { focused: false, tag: 'BODY', label: '', visible: false, ring: false, glassReady: false };
        const rect = el.getBoundingClientRect();
        const inViewport = rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0
            && rect.bottom <= window.innerHeight + 1 && rect.right <= window.innerWidth + 1;
        const focusVisible = el.matches(':focus-visible');
        const inspect = (node) => {
            if (!node) return { ok: false, outline: 'none', shadow: 'none' };
            const cs = getComputedStyle(node);
            const ow = parseFloat(cs.outlineWidth) || 0;
            const outlineOk = cs.outlineStyle !== 'none' && ow >= 1;
            const shadowOk = cs.boxShadow && cs.boxShadow !== 'none';
            return { ok: outlineOk || shadowOk, outline: `${cs.outlineWidth} ${cs.outlineStyle}`, shadow: cs.boxShadow };
        };
        const selfRing = inspect(el);
        const host = el.closest('[data-glass-host]');
        const hostRing = host && host !== el ? inspect(host) : { ok: false, outline: 'none', shadow: 'none' };
        const ring = selfRing.ok || hostRing.ok;
        const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.getAttribute('placeholder') || '').trim().slice(0, 28);
        return {
            focused: true,
            tag: el.tagName,
            type: el.getAttribute('type') || '',
            name: el.getAttribute('name') || '',
            label,
            focusVisible,
            inViewport,
            ring,
            glassReady: Boolean(el.hasAttribute('data-glass-ready') || host?.hasAttribute('data-glass-ready')),
            outline: selfRing.outline,
            shadow: selfRing.shadow,
            inDialog: Boolean(el.closest('.swan-sign-in')),
        };
    }""")


def keyboard_walkthrough_390(browser, origin, errors, dark: bool, shot_path: Path | None):
    theme_name = "dark" if dark else "light"
    ctx, page = create_page(browser, origin, errors, mobile=True, dark=dark)
    try:
        with page.expect_response(lambda r: urlsplit(r.url).path == "/api/publication" and r.request.method == "GET"):
            open_page(page, "/")
        expect(page.locator("html[data-entered]")).to_have_count(1)
        metrics_home = check_no_overflow(page, f"390-{theme_name}-home")
        assert metrics_home["theme"] == theme_name, f"expected theme {theme_name}, got {metrics_home['theme']}"

        # Open sign-in via keyboard (focus button then Enter).
        login_btn = page.get_by_role("button", name="登录", exact=True)
        expect(login_btn).to_be_visible()
        login_btn.focus()
        expect(login_btn).to_be_focused()
        page.keyboard.press("Enter")
        dialog = page.locator(".swan-sign-in")
        expect(dialog).to_be_visible()
        check_no_overflow(page, f"390-{theme_name}-signin")

        # Initial focus should land inside the dialog (username input).
        first = check_focus_ring_visible(page)
        assert first["inDialog"] and first["name"] == "username", f"initial focus unexpected: {first}"

        missing_rings = []

        def record_stop(section: str, stops: list, info: dict):
            key = f"{info['tag']}:{info['name'] or info['label']}"
            stops.append(key)
            if info["focusVisible"] and not info["ring"]:
                missing_rings.append({
                    "section": section,
                    "control": key,
                    "glassReady": info["glassReady"],
                    "outline": info["outline"],
                    "shadow": info["shadow"],
                })

        # Tab through login dialog controls and verify focus stays trapped in dialog.
        login_stops = [f"{first['tag']}:{first['name'] or first['label']}"]
        forgot_reached = False
        for _ in range(12):
            page.keyboard.press("Tab")
            info = check_focus_ring_visible(page)
            assert info["inDialog"], f"focus escaped login dialog on Tab: {info}"
            record_stop("login", login_stops, info)
            if "忘记密码" in info["label"]:
                forgot_reached = True
                break
        assert forgot_reached, f"Tab did not reach '忘记密码？': {login_stops}"

        # Press Enter to enter recovery flow.
        page.keyboard.press("Enter")
        expect(dialog.locator("form.sp-recover")).to_be_visible()
        check_no_overflow(page, f"390-{theme_name}-recover-email")

        # Wait frames for React focus effect on firstField.
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        rec_first = check_focus_ring_visible(page)
        assert rec_first["inDialog"] and rec_first["type"] == "email", f"email recovery initial focus unexpected: {rec_first}"

        # Tab forward across email recovery controls until '用恢复码找回'.
        email_stops = [f"{rec_first['tag']}:email"]
        offline_reached = False
        for _ in range(10):
            page.keyboard.press("Tab")
            info = check_focus_ring_visible(page)
            assert info["inDialog"], f"focus escaped email recovery dialog: {info}"
            record_stop("email_recovery", email_stops, info)
            if "用恢复码找回" in info["label"]:
                offline_reached = True
                break
        assert offline_reached, f"Tab did not reach '用恢复码找回': {email_stops}"

        # Test Shift+Tab backward movement.
        page.keyboard.press("Shift+Tab")
        prev_info = check_focus_ring_visible(page)
        assert prev_info["inDialog"] and "用恢复码找回" not in prev_info["label"], f"Shift+Tab failed: {prev_info}"
        page.keyboard.press("Tab")
        again_info = check_focus_ring_visible(page)
        assert "用恢复码找回" in again_info["label"], f"Tab back to offline button failed: {again_info}"

        # Press Enter to switch to recovery-code form.
        page.keyboard.press("Enter")
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        check_no_overflow(page, f"390-{theme_name}-recover-offline")
        off_first = check_focus_ring_visible(page)
        assert off_first["inDialog"] and off_first["name"] == "name", f"offline initial focus unexpected: {off_first}"

        offline_stops = [f"{off_first['tag']}:name"]
        for _ in range(9):
            page.keyboard.press("Tab")
            info = check_focus_ring_visible(page)
            assert info["inDialog"], f"focus escaped offline recovery dialog: {info}"
            record_stop("offline_recovery", offline_stops, info)

        if shot_path is not None:
            redacted_screenshot(page, shot_path)

        # Press Escape to close dialog cleanly and verify focus returns outside dialog.
        page.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        after_esc = check_focus_ring_visible(page)
        check_no_overflow(page, f"390-{theme_name}-after-esc")

        return {
            "theme": theme_name,
            "overflow": False,
            "login_order": login_stops,
            "email_order": email_stops,
            "offline_order": offline_stops,
            "missing_focus_rings": missing_rings,
            "after_escape_focus": f"{after_esc['tag']}:{after_esc['label']}",
        }
    finally:
        ctx.close()


def resolve_chromium_executable(playwright):
    default_path = Path(playwright.chromium.executable_path)
    if default_path.exists():
        return None
    roots = []
    env_dir = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if env_dir and env_dir != "0":
        roots.append(Path(env_dir))
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        roots.append(Path(local_app) / "ms-playwright")
    roots.append(Path.home() / ".cache" / "ms-playwright")
    patterns = (
        "chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell.exe",
        "chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
        "chromium-*/chrome-*/chrome.exe",
        "chromium-*/chrome-*/chrome",
    )
    for root in roots:
        if not root.is_dir():
            continue
        for pattern in patterns:
            matches = sorted(root.glob(pattern), reverse=True)
            if matches:
                return str(matches[0])
    return None


@contextmanager
def launch_chromium(playwright, origin: str):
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
        yield browser


def run_verification(origin: str, shots_dir: Path | None):
    errors = []
    # Explicit list of expected negative-test HTTP statuses.
    expected_statuses = {
        ("/api/login", 401),
        ("/api/reset", 400),
        ("/api/desk", 401),
        ("/api/boards", 401),
        ("/api/network", 401),
        ("/api/state", 401),
    }

    suffix = secrets.token_hex(3)
    username = f"rec_user_{suffix}"
    email = f"rec-{suffix}@example.invalid"
    pw1 = "Pw1_" + secrets.token_urlsafe(14)
    pw2 = "Pw2_" + secrets.token_urlsafe(14)
    pw3 = "Pw3_" + secrets.token_urlsafe(14)
    pw_dup_mail = "PwDm_" + secrets.token_urlsafe(14)
    pw_dup_key = "PwDk_" + secrets.token_urlsafe(14)
    redactions = [username, email, pw1, pw2, pw3, pw_dup_mail, pw_dup_key]

    findings = {}

    with sync_playwright() as playwright, launch_chromium(playwright, origin) as browser:
        # ------------------------------------------------------------------
        # SETUP: Enable registration in demo fixture, then register synthetic user
        # ------------------------------------------------------------------
        owner_enable_registration(browser, origin, errors)
        ctx_a, page_setup = create_page(browser, origin, errors, allowed_status=expected_statuses)
        register_synthetic_user(page_setup, username, pw1)
        bind_email_in_security(page_setup, email, pw1)
        key1 = generate_recovery_key(page_setup, pw1)
        redactions.append(key1)
        setup_workspace_fixtures(page_setup)
        print(f"PASS setup: registered synthetic user ({mask_email(email)}), bound email, issued key #1, prepared saved/board/profile")

        # ------------------------------------------------------------------
        # SCENARIO 1: Full email recovery + multi-tab old-session write checks
        # ------------------------------------------------------------------
        # Open 4 old logged-in tabs in Context A BEFORE password reset.
        tab_saved = ctx_a.new_page()
        open_page(tab_saved, "/dashboard#saved")
        expect(tab_saved.locator('.ws-collection article[data-id="switch"]')).to_be_visible()

        tab_board = ctx_a.new_page()
        open_page(tab_board, "/dashboard#boards")
        board_open = tab_board.locator(".pb-board-open").first
        expect(board_open).to_be_visible()
        board_open.click()
        expect(tab_board.locator(".pb-editor")).to_be_visible()
        expect(tab_board.locator(".pb-note-field textarea")).to_be_visible()

        tab_profile = ctx_a.new_page()
        open_page(tab_profile, "/dashboard#profile")
        expect(tab_profile.locator('input[name="nickname"]')).to_be_visible()

        tab_components = ctx_a.new_page()
        open_page(tab_components, "/components")
        expect(tab_components.get_by_role("button", name="工作台", exact=True)).to_be_visible()
        expect(tab_components.locator('article[data-id="switch"] .sw-caption button[aria-pressed]')).to_have_attribute("aria-pressed", "true")

        # Perform full email password reset in isolated Context B.
        ctx_b, page_b = create_page(browser, origin, errors, allowed_status=expected_statuses)
        dialog_b = open_sign_in_dialog(page_b)
        dialog_b.get_by_role("button", name="忘记密码？", exact=True).click()
        expect(dialog_b.locator("form.sp-recover")).to_be_visible()
        dialog_b.locator('input[type="email"]').fill(email)
        with page_b.expect_response(lambda r: urlsplit(r.url).path == "/api/reset" and r.request.method == "POST") as req_r:
            dialog_b.get_by_role("button", name="发送验证码", exact=True).click()
        assert req_r.value.status == 200, f"reset request failed: {req_r.value.status}"
        status_b = dialog_b.locator('form.sp-recover [role="status"]')
        expect(status_b).to_be_visible()
        mail_code_match = re.search(r"(\d{6})", status_b.inner_text())
        assert mail_code_match, "simulated delivery code not displayed for email reset"
        mail_code = mail_code_match.group(1)
        redactions.append(mail_code)

        dialog_b.locator('input[name="code"]').fill(mail_code)
        dialog_b.locator('input[name="password"]').fill(pw2)
        with page_b.expect_response(lambda r: urlsplit(r.url).path == "/api/reset" and r.request.method == "POST") as reset_r:
            dialog_b.get_by_role("button", name="重设密码", exact=True).click()
        assert reset_r.value.status == 200, f"email reset failed: {reset_r.value.status}"
        expect(dialog_b.locator('[role="status"]')).to_contain_text("已保存")
        print("PASS email recovery: simulated delivery code verified and password reset succeeded")

        # Replay consumed email code -> must reject with 400 and NOT change password.
        dialog_b.get_by_role("button", name="返回", exact=True).click()
        expect(dialog_b.locator('input[name="username"]')).to_be_visible()
        dialog_b.get_by_role("button", name="忘记密码？", exact=True).click()
        expect(dialog_b.locator('[role="status"]')).to_have_count(0)  # No stale success banner!
        dialog_b.get_by_role("button", name="已有邮箱验证码", exact=True).click()
        dialog_b.locator('input[type="email"]').fill(email)
        dialog_b.locator('input[name="code"]').fill(mail_code)
        dialog_b.locator('input[name="password"]').fill(pw_dup_mail)
        with page_b.expect_response(lambda r: urlsplit(r.url).path == "/api/reset" and r.request.method == "POST") as dup_mail_r:
            dialog_b.get_by_role("button", name="重设密码", exact=True).click()
        assert dup_mail_r.value.status == 400, f"replayed email code expected 400, got {dup_mail_r.value.status}"
        dup_mail_alert = dialog_b.locator('form.sp-recover [role="alert"]')
        expect(dup_mail_alert).to_be_visible()
        findings["replayed_email_code_alert"] = dup_mail_alert.inner_text().strip()
        print(f"PASS consumed email code replay rejected (400): {findings['replayed_email_code_alert']}")

        # Verify old password & replayed password fail, new password succeeds.
        login_via_dialog(page_b, username, pw1, expect_ok=False)
        login_via_dialog(page_b, username, pw_dup_mail, expect_ok=False)
        login_via_dialog(page_b, username, pw2, expect_ok=True)
        print("PASS password verification after email reset: old & replayed passwords rejected, new password logs in")

        # Now test old logged-in tabs in Context A (WITHOUT reloading/focusing first).
        # 1) Old tab: Project Board note save (/api/boards)
        note_box = tab_board.locator(".pb-note-field textarea")
        note_box.fill("旧会话尝试写入备注")
        save_note_btn = tab_board.locator(".pb-note-save")
        with tab_board.expect_response(lambda r: urlsplit(r.url).path == "/api/boards" and r.request.method == "POST") as board_r:
            save_note_btn.click()
        assert board_r.value.status == 401, f"old board tab expected 401, got {board_r.value.status}"
        expect(tab_board.locator(".pb-inline-error")).to_be_visible()
        board_alert = tab_board.locator(".pb-inline-error span").inner_text().strip()
        board_note_status = tab_board.locator('.pb-note-foot [aria-live="polite"]').inner_text().strip()
        board_false_saved = tab_board.locator(".pb-saved-mark").count()
        board_returned_gate = tab_board.locator(".ws-gate").count() > 0 or tab_board.locator(".swan-sign-in").count() > 0
        assert board_false_saved == 0 and "已保存" not in board_note_status, "old board tab falsely reported saved"
        findings["old_tab_board"] = {
            "status": board_r.value.status,
            "inline_alert": board_alert,
            "note_status": board_note_status,
            "false_saved": False,
            "auto_returned_to_login": board_returned_gate,
        }
        print(f"OBSERVE old tab (board note): 401, alert='{board_alert}', note='{board_note_status}', auto_login={board_returned_gate}")

        # 2) Old tab: Profile save (/api/network)
        tab_profile.locator('input[name="nickname"]').fill("旧会话修改署名")
        with tab_profile.expect_response(lambda r: urlsplit(r.url).path == "/api/network" and r.request.method == "POST") as prof_r:
            tab_profile.get_by_role("button", name="保存更改", exact=True).click()
        assert prof_r.value.status == 401, f"old profile tab expected 401, got {prof_r.value.status}"
        prof_alert_el = tab_profile.locator('.cpg-overview [role="alert"]')
        expect(prof_alert_el).to_be_visible()
        prof_alert = prof_alert_el.inner_text().strip()
        prof_false_saved = tab_profile.locator('.cpg-overview [role="status"]').count()
        prof_returned_gate = tab_profile.locator(".ws-gate").count() > 0 or tab_profile.locator(".swan-sign-in").count() > 0
        assert prof_false_saved == 0 and "已保存" not in prof_alert, "old profile tab falsely reported saved"
        findings["old_tab_profile"] = {
            "status": prof_r.value.status,
            "alert": prof_alert,
            "false_saved": False,
            "auto_returned_to_login": prof_returned_gate,
        }
        print(f"OBSERVE old tab (profile): 401, alert='{prof_alert}', auto_login={prof_returned_gate}")

        # 3) Old tab: /components bookmark toggle (/api/state)
        comp_btn = tab_components.locator('article[data-id="switch"] .sw-caption button[aria-pressed]')
        with tab_components.expect_response(lambda r: urlsplit(r.url).path == "/api/state" and r.request.method == "PATCH") as comp_r:
            comp_btn.click()
        assert comp_r.value.status == 401, f"old components tab expected 401, got {comp_r.value.status}"
        expect(tab_components.locator(".swan-sign-in")).to_be_visible()
        comp_dialog_title = tab_components.locator(".swan-sign-in h2").inner_text().strip()
        comp_dialog_note = tab_components.locator(".swan-sign-in-note").inner_text().strip()
        comp_has_expiry_wording = any(w in (comp_dialog_title + comp_dialog_note) for w in ("失效", "过期", "重新登录"))
        findings["old_tab_components"] = {
            "status": comp_r.value.status,
            "opened_sign_in_dialog": True,
            "dialog_title": comp_dialog_title,
            "dialog_note": comp_dialog_note,
            "explicit_expiry_wording": comp_has_expiry_wording,
        }
        print(f"OBSERVE old tab (/components bookmark): 401, opened SignIn dialog (explicit_expiry_wording={comp_has_expiry_wording})")

        # 4) Old tab: /dashboard#saved unsave (/api/desk)
        unsave_btn = tab_saved.locator('.ws-collection article[data-id="switch"] button[aria-pressed="true"]')
        with tab_saved.expect_response(lambda r: urlsplit(r.url).path == "/api/desk" and r.request.method == "PATCH") as desk_r:
            unsave_btn.click()
        assert desk_r.value.status == 401, f"old saved tab expected 401, got {desk_r.value.status}"
        expect(tab_saved.locator(".ws-gate")).to_be_visible()
        gate_text = tab_saved.locator(".ws-gate").inner_text().strip().replace("\n", " | ")
        gate_alerts = tab_saved.locator('[role="alert"]').count()
        findings["old_tab_saved"] = {
            "status": desk_r.value.status,
            "returned_to_ws_gate": True,
            "gate_alert_count": gate_alerts,
            "gate_summary": gate_text,
        }
        print(f"OBSERVE old tab (/dashboard#saved unsave): 401, returned to ws-gate (alerts={gate_alerts}, text='{gate_text}')")

        # 5) Check window focus recovery on tab_board (simulating user switching back to tab)
        with tab_board.expect_response(lambda r: urlsplit(r.url).path == "/api/desk" and r.request.method == "GET"):
            tab_board.evaluate("() => window.dispatchEvent(new Event('focus'))")
        expect(tab_board.locator(".ws-gate")).to_be_visible()
        print("PASS old board tab returns to ws-gate upon window focus refresh")

        ctx_a.close()

        # ------------------------------------------------------------------
        # SCENARIO 2: One-time recovery code + replay rejection + state cleanup
        # ------------------------------------------------------------------
        # Confirm key #1 was revoked by email password reset (security page should show '生成恢复码').
        open_page(page_b, "/dashboard#security")
        expect(page_b.locator(".sc-keys").get_by_role("button", name="生成恢复码", exact=True)).to_be_visible()
        print("PASS previous recovery key automatically revoked after password reset")

        # Issue fresh recovery key #2 using pw2.
        key2 = generate_recovery_key(page_b, pw2)
        redactions.append(key2)
        ctx_b.close()

        # Owner approves recovery code verification via /admin UI.
        owner_authorize_recovery(browser, origin, errors, username)
        print("PASS owner approved offline recovery code verification in /admin")

        # Open a 390px old logged-in tab (Context C) BEFORE offline recovery reset.
        ctx_old_390, page_old_390 = create_page(
            browser, origin, errors, allowed_status=expected_statuses, mobile=True, dark=False
        )
        login_via_dialog(page_old_390, username, pw2, expect_ok=True)
        open_page(page_old_390, "/dashboard#boards")
        expect(page_old_390.locator(".pb-board-open").first).to_be_visible()
        page_old_390.locator(".pb-board-open").first.click()
        expect(page_old_390.locator(".pb-editor")).to_be_visible()

        # Open a 390px recovery session (Context D) to test back/switch cleanup + recovery key reset + replay.
        ctx_d, page_d = create_page(
            browser, origin, errors, allowed_status=expected_statuses, mobile=True, dark=False
        )
        dialog_d = open_sign_in_dialog(page_d)

        # (a) Trigger login error -> switch to Forgot -> Back -> verify no stale login error.
        dialog_d.locator('input[name="username"]').fill(username)
        dialog_d.locator('input[name="password"]').fill(pw1)
        with page_d.expect_response(lambda r: urlsplit(r.url).path == "/api/login"):
            dialog_d.get_by_role("button", name="登录", exact=True).click()
        expect(dialog_d.locator(".swan-sign-in-error")).to_be_visible()
        dialog_d.get_by_role("button", name="忘记密码？", exact=True).click()
        expect(dialog_d.locator('[role="alert"]')).to_have_count(0)
        dialog_d.get_by_role("button", name="返回", exact=True).click()
        expect(dialog_d.locator(".swan-sign-in-error")).to_have_count(0)
        print("PASS back navigation clears login error without residue")

        # (b) Trigger error in email recovery -> switch to offline recovery -> verify no residue.
        dialog_d.get_by_role("button", name="忘记密码？", exact=True).click()
        dialog_d.get_by_role("button", name="已有邮箱验证码", exact=True).click()
        dialog_d.locator('input[type="email"]').fill(email)
        dialog_d.locator('input[name="code"]').fill("000000")
        dialog_d.locator('input[name="password"]').fill(pw3)
        with page_d.expect_response(lambda r: urlsplit(r.url).path == "/api/reset") as bad_code_r:
            dialog_d.get_by_role("button", name="重设密码", exact=True).click()
        assert bad_code_r.value.status == 400
        expect(dialog_d.locator('form.sp-recover [role="alert"]')).to_be_visible()
        dialog_d.get_by_role("button", name="用恢复码找回", exact=True).click()
        expect(dialog_d.locator('form.sp-recover [role="alert"]')).to_have_count(0)
        expect(dialog_d.locator('form.sp-recover [role="status"]')).to_have_count(0)

        # (c) Trigger password mismatch error in offline recovery -> switch to email -> switch back -> no residue.
        dialog_d.locator('input[name="name"]').fill(username)
        dialog_d.locator('input[name="code"]').fill(key2)
        dialog_d.locator('input[name="password"]').fill(pw3)
        dialog_d.locator('input[name="again"]').fill(pw_dup_key)
        dialog_d.get_by_role("button", name="重设密码", exact=True).click()
        expect(dialog_d.locator('form.sp-recover [role="alert"]')).to_have_text("两次输入的密码不一致。")
        dialog_d.get_by_role("button", name="用邮箱找回", exact=True).click()
        expect(dialog_d.locator('form.sp-recover [role="alert"]')).to_have_count(0)
        dialog_d.get_by_role("button", name="用恢复码找回", exact=True).click()
        expect(dialog_d.locator('form.sp-recover [role="alert"]')).to_have_count(0)
        print("PASS switching between email and recovery-code modes clears prior alerts/statuses")

        # (d) Complete valid recovery-code reset (pw2 -> pw3).
        dialog_d.locator('input[name="name"]').fill(username)
        dialog_d.locator('input[name="code"]').fill(key2)
        dialog_d.locator('input[name="password"]').fill(pw3)
        dialog_d.locator('input[name="again"]').fill(pw3)
        with page_d.expect_response(lambda r: urlsplit(r.url).path == "/api/reset" and r.request.method == "POST") as key_ok_r:
            dialog_d.get_by_role("button", name="重设密码", exact=True).click()
        assert key_ok_r.value.status == 200, f"offline recovery reset failed: {key_ok_r.value.status}"
        expect(dialog_d.locator('form.sp-recover [role="status"]')).to_contain_text("已保存")
        print("PASS one-time recovery code reset succeeded")

        # (e) Navigate back and re-enter recovery -> verify success banner does NOT linger -> replay key #2.
        dialog_d.get_by_role("button", name="返回", exact=True).click()
        dialog_d.get_by_role("button", name="忘记密码？", exact=True).click()
        expect(dialog_d.locator('form.sp-recover [role="status"]')).to_have_count(0)
        dialog_d.get_by_role("button", name="用恢复码找回", exact=True).click()
        dialog_d.locator('input[name="name"]').fill(username)
        dialog_d.locator('input[name="code"]').fill(key2)
        dialog_d.locator('input[name="password"]').fill(pw_dup_key)
        dialog_d.locator('input[name="again"]').fill(pw_dup_key)
        with page_d.expect_response(lambda r: urlsplit(r.url).path == "/api/reset" and r.request.method == "POST") as key_dup_r:
            dialog_d.get_by_role("button", name="重设密码", exact=True).click()
        assert key_dup_r.value.status == 400, f"replayed recovery key expected 400, got {key_dup_r.value.status}"
        key_dup_alert = dialog_d.locator('form.sp-recover [role="alert"]')
        expect(key_dup_alert).to_be_visible()
        findings["replayed_recovery_key_alert"] = key_dup_alert.inner_text().strip()
        check_no_overflow(page_d, "390-light-replayed-key")
        if shots_dir is not None:
            redacted_screenshot(page_d, shots_dir / "recovery-390-reset.png", redactions)
        print(f"PASS consumed recovery key replay rejected (400): {findings['replayed_recovery_key_alert']}")

        # Verify password was NOT overwritten by replayed key; pw3 works, pw2 and pw_dup_key fail.
        login_via_dialog(page_d, username, pw2, expect_ok=False)
        login_via_dialog(page_d, username, pw_dup_key, expect_ok=False)
        login_via_dialog(page_d, username, pw3, expect_ok=True)
        open_page(page_d, "/dashboard#security")
        expect(page_d.locator(".sc-keys").get_by_role("button", name="生成恢复码", exact=True)).to_be_visible()
        print("PASS password unchanged by replay; pw3 logs in and recovery key is permanently consumed")
        ctx_d.close()

        # (f) Trigger write in 390px old logged-in tab after recovery-code reset and capture redacted screenshot.
        old_note = page_old_390.locator(".pb-note-field textarea")
        old_note.fill("390窄屏旧窗口写入测试")
        with page_old_390.expect_response(lambda r: urlsplit(r.url).path == "/api/boards" and r.request.method == "POST") as old_390_r:
            page_old_390.locator(".pb-note-save").click()
        assert old_390_r.value.status == 401
        expect(page_old_390.locator(".pb-inline-error")).to_be_visible()
        assert page_old_390.locator(".pb-saved-mark").count() == 0
        check_no_overflow(page_old_390, "390-light-old-tab-error")
        page_old_390.locator(".pb-inline-error").scroll_into_view_if_needed()
        if shots_dir is not None:
            redacted_screenshot(page_old_390, shots_dir / "recovery-390-old-tab.png", redactions)
        ctx_old_390.close()
        print("PASS 390px old tab rejected stale write (401) without false 'saved' notice")

        # ------------------------------------------------------------------
        # SCENARIO 3: 390px light & dark keyboard walkthrough + focus ring checks
        # ------------------------------------------------------------------
        kb_light = keyboard_walkthrough_390(browser, origin, errors, dark=False, shot_path=None)
        kb_dark = keyboard_walkthrough_390(
            browser, origin, errors, dark=True,
            shot_path=(shots_dir / "recovery-390-dark.png") if shots_dir is not None else None,
        )
        findings["keyboard_390_light"] = kb_light
        findings["keyboard_390_dark"] = kb_dark
        print(f"PASS 390px keyboard walkthrough (light): {kb_light}")
        print(f"PASS 390px keyboard walkthrough (dark):  {kb_dark}")

    assert not errors, f"unexpected browser/network errors: {errors}"
    return findings


def main():
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots-dir", type=Path, default=None,
                        help="External directory outside the git repo for redacted 390px screenshots.")
    args = parser.parse_args()
    shots_dir = args.screenshots_dir.resolve() if args.screenshots_dir else None
    if shots_dir is not None:
        try:
            shots_dir.relative_to(ROOT)
        except ValueError:
            pass
        else:
            raise SystemExit("Refusing to write screenshots inside the git repository.")

    with HELPER.fixture() as origin:
        print("Started isolated site fixture")
        findings = run_verification(origin, shots_dir)
    print("SUMMARY findings:", findings)
    print("PASS recovery verification and fixture shutdown")


if __name__ == "__main__":
    main()
