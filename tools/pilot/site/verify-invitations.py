"""Independent Playwright acceptance checks for invitation-code registration.

Exercises only a freshly spawned isolated local --site fixture started via
verify-browser.py. Output prints counts, statuses, timings and step labels
only; no invitation codes, passwords, cookies, tokens or synthetic account
names are ever printed.
"""
import os
import re
import runpy
import secrets
import shutil
import sqlite3
import tempfile
import time
import traceback
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

site = runpy.run_path(str(Path(__file__).with_name("verify-browser.py")))

INVITE_ERROR = "邀请码无效、已过期或名额已用完。请联系邀请人。"
LOGIN_ERROR = "用户名或密码不正确。"
INVITE_NOTE = "当前仅限邀请注册，请填写站长提供的邀请码。"


@contextmanager
def isolated_fixture():
    """Run verify-browser.py's fixture() with a private ASCII temp root.

    The private temp root contains only this run's ephemeral databases so the
    expired-batch check can backdate one synthetic batch row without touching
    any repository or external state, and is deleted on exit.
    """
    private_tmp = Path(tempfile.mkdtemp(prefix="swan-inv-"))
    saved = {key: os.environ.get(key) for key in ("TEMP", "TMP", "TMPDIR")}
    for key in saved:
        os.environ[key] = str(private_tmp)
    try:
        with site["fixture"]() as origin:
            # Restore host TEMP immediately now that the disposable fixture DBs exist in private_tmp.
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
            yield origin, private_tmp
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        shutil.rmtree(private_tmp, ignore_errors=True)


def resolve_chromium_executable(playwright):
    """Return None to use Playwright's default binary, or fall back to an installed local ms-playwright build."""
    default_exe = playwright.chromium.executable_path
    if default_exe and Path(default_exe).exists():
        return None
    roots = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        roots.append(Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    roots.append(Path.home() / ".cache" / "ms-playwright")
    patterns = (
        "chromium-*/chrome-win*/chrome.exe",
        "chromium-*/chrome-linux*/chrome",
        "chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium",
    )
    for root in roots:
        if not root.exists():
            continue
        for pattern in patterns:
            matches = sorted(root.glob(pattern))
            if matches:
                return str(matches[-1])
    return None


def make_page(browser, origin, stats, *, mobile=False, allowed_statuses=None):
    """Create a hardened browser context with loopback-only policy and strict tracking."""
    expected = set(allowed_statuses or ())
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="reduce",
        viewport={"width": 390, "height": 844} if mobile else {"width": 1440, "height": 960},
        is_mobile=mobile,
        has_touch=mobile,
        color_scheme="light",
    )
    context.set_default_timeout(15000)

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            return route.continue_()
        stats["errors"].append("blocked off-site request")
        route.abort()

    def block_socket(socket):
        stats["errors"].append("blocked websocket")
        socket.close()

    def watch_response(response):
        status = response.status
        path = urlsplit(response.url).path
        if status >= 500:
            stats["server_5xx"] += 1
            stats["errors"].append(f"server {status} on {path}")
        elif status >= 400:
            if (path, status) in expected:
                stats["expected_4xx"] += 1
            else:
                stats["errors"].append(f"unexpected {status} on {path}")

    def browser_error(event):
        stats["browser_errors"] += 1
        react = re.search(r"Minified React error #([0-9]+)", event.error.message)
        name = event.error.name
        label = name if re.fullmatch(r"[a-zA-Z]{1,32}", name) else "error"
        stats["errors"].append("React #" + react[1] if react else "browser " + label)

    context.add_init_script("""if (globalThis.ServiceWorkerContainer) {
        Object.defineProperty(ServiceWorkerContainer.prototype, "register", {
            value: async () => { throw new Error("Service workers disabled for the local fixture") }
        })
    }""")
    context.on("serviceworker", lambda _: stats["errors"].append("unexpected service worker"))
    context.route("**/*", local_only)
    context.route_web_socket("**/*", block_socket)
    context.on("response", watch_response)
    context.on("weberror", browser_error)
    return context.new_page()


def synthetic_credentials():
    """Return a fresh synthetic username and password pair (never logged)."""
    return "验收用户" + secrets.token_hex(4), secrets.token_hex(16)


def check_layout(page, container_selector, label):
    """Verify no document horizontal overflow and dialog/controls fit inside dialog & viewport."""
    metrics = page.evaluate(
        """selector => {
            const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
            const container = selector ? document.querySelector(selector) : null;
            if (!container) {
                return { docOverflow, found: false };
            }
            const rect = container.getBoundingClientRect();
            const containerClipped = rect.left < -1 || rect.right > window.innerWidth + 1;
            const controls = Array.from(container.querySelectorAll('input, button, [role="alert"], .swan-consent, .iv-line'));
            let controlClipped = 0;
            for (const el of controls) {
                const r = el.getBoundingClientRect();
                if (r.width === 0 && r.height === 0) continue;
                if (r.left < -1 || r.right > window.innerWidth + 1 || r.left < rect.left - 2 || r.right > rect.right + 2) {
                    controlClipped++;
                }
            }
            return {
                docOverflow,
                found: true,
                containerClipped,
                controlClipped,
                width: window.innerWidth,
            };
        }""",
        container_selector,
    )
    assert metrics["found"], f"layout container missing ({label})"
    assert not metrics["docOverflow"], f"document horizontal overflow ({label})"
    assert not metrics["containerClipped"], f"dialog clips viewport horizontally ({label})"
    assert metrics["controlClipped"] == 0, f"form controls clip viewport or dialog ({label})"
    return metrics["width"]


def admin_user_total(admin):
    """Read current total account count via authenticated admin session."""
    total = admin.evaluate(
        """async () => {
            const res = await fetch('/api/admin/users?page=1&size=10', { cache: 'no-store' });
            if (!res.ok) throw new Error('users query failed');
            const data = await res.json();
            return Number(data.total);
        }"""
    )
    assert isinstance(total, int) and total > 0
    return total


def set_invite_only_mode(admin, enabled):
    """Toggle registration + invite-only mode on /admin#settings and save."""
    form = admin.locator(".ops-config")
    expect(form).to_be_visible()
    switches = form.locator(".ops-switch")
    if enabled:
        switches.nth(0).locator("label").click()
        expect(switches).to_have_count(3)
        switches.nth(1).locator("label").click()
    else:
        switches.nth(0).locator("label").click()
    save_btn = form.get_by_role("button", name="保存配置", exact=True)
    with admin.expect_response(
        lambda r: urlsplit(r.url).path == "/api/admin/settings" and r.request.method == "PATCH"
    ) as reply:
        save_btn.click()
    data = reply.value.json()
    assert reply.value.ok
    assert data["registration"] is enabled
    assert bool(data.get("inviteOnly")) is enabled
    expect(save_btn).to_be_disabled()


def open_invitation_dialog(admin):
    """Open the invitation manager dialog from /admin#settings."""
    trigger = admin.get_by_role("button", name="管理邀请码", exact=True)
    expect(trigger).to_be_visible()
    with admin.expect_response(
        lambda r: urlsplit(r.url).path == "/api/admin/invitations" and r.request.method == "GET"
    ) as reply:
        trigger.click()
    assert reply.value.ok and reply.value.json()["enabled"] is True
    dialog = admin.locator('dialog[aria-label="管理邀请码"]')
    expect(dialog).to_be_visible()
    return dialog


def issue_batch(admin, dialog, *, capacity=1, days=1):
    """Issue an invitation batch via the admin UI and return (batch_id, code, seats)."""
    cap_trigger = dialog.locator('button[aria-label="邀请名额"]')
    cap_trigger.click()
    dialog.get_by_role("option", name=f"{capacity} 人", exact=True).click()

    day_trigger = dialog.locator('button[aria-label="邀请有效期"]')
    day_trigger.click()
    dialog.get_by_role("option", name=f"{days} 天", exact=True).click()

    with admin.expect_response(
        lambda r: urlsplit(r.url).path == "/api/admin/invitations" and r.request.method == "PATCH"
    ) as reply:
        dialog.get_by_role("button", name="生成邀请码", exact=True).click()
    assert reply.value.ok
    payload = reply.value.json()
    batch_id = payload["issued"]["id"]
    seats = payload["seats"]

    pass_box = dialog.locator(".iv-pass")
    expect(pass_box).to_be_visible()
    expect(pass_box).to_contain_text(f"{capacity} 个名额")
    code = pass_box.locator("code").inner_text().strip()
    assert len(code) == 23  # XXXXX-XXXXX-XXXXX-XXXXX

    dialog.get_by_role("button", name="已保存，隐藏", exact=True).click()
    expect(pass_box).to_have_count(0)
    expect(dialog.locator(".iv-meta b")).to_have_text(f"可用名额 {seats}")
    row = dialog.locator(f'.iv-line[data-batch="{batch_id}"]')
    expect(row).to_be_visible()
    expect(row).to_contain_text(f"0 / {capacity}")
    expect(row).to_contain_text("可使用")
    return batch_id, code, seats


def refresh_batches(admin, dialog):
    """Click 刷新批次 and return the ledger JSON."""
    with admin.expect_response(
        lambda r: urlsplit(r.url).path == "/api/admin/invitations" and r.request.method == "GET"
    ) as reply:
        dialog.get_by_role("button", name="刷新批次", exact=True).click()
    assert reply.value.ok
    return reply.value.json()


def revoke_batch(admin, dialog, batch_id):
    """Revoke an active batch via the two-step confirmation control."""
    row = dialog.locator(f'.iv-line[data-batch="{batch_id}"]')
    row.locator(f'[data-iv-revoke="{batch_id}"]').click()
    confirm_group = row.locator(".iv-confirm")
    expect(confirm_group).to_be_visible()
    with admin.expect_response(
        lambda r: urlsplit(r.url).path == "/api/admin/invitations" and r.request.method == "PATCH"
    ) as reply:
        confirm_group.get_by_role("button", name="确认撤回", exact=True).click()
    assert reply.value.ok
    expect(row).to_contain_text("已撤回")
    expect(row.locator(f'[data-iv-revoke="{batch_id}"]')).to_have_count(0)
    return reply.value.json()


def backdate_batch_expiry(private_tmp, batch_id):
    """Set one synthetic batch's expires timestamp to the past in the disposable ops.db."""
    matches = list(private_tmp.glob("swan-local-demo-*/ops.db"))
    assert len(matches) == 1, "expected exactly one disposable ops.db"
    conn = sqlite3.connect(str(matches[0]), timeout=5.0)
    try:
        conn.isolation_level = None
        cur = conn.cursor()
        cur.execute("BEGIN IMMEDIATE")
        cur.execute(
            "UPDATE invitation_batches SET expires = created - 60000 WHERE id = ?",
            (batch_id,),
        )
        assert cur.rowcount == 1
        cur.execute("COMMIT")
    finally:
        conn.close()


def open_register_dialog(page):
    """Open /components?login=1 and switch to the registration form."""
    site["open_page"](page, "/components?login=1")
    dialog = page.locator(".swan-sign-in")
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name="注册账号", exact=True).click()
    expect(dialog.locator(".swan-sign-in-note")).to_have_text(INVITE_NOTE)
    expect(dialog.locator('input[name="invitation"]')).to_be_visible()
    return dialog


def fill_register_form(dialog, username, password, code):
    """Populate registration inputs without logging values."""
    dialog.locator('input[name="username"]').fill(username)
    dialog.locator('input[name="password"]').fill(password)
    if code is not None:
        dialog.locator('input[name="invitation"]').fill(code)
    consent = dialog.locator('.swan-consent input[name="privacy"]')
    if not consent.is_checked():
        consent.check()


def verify_login_result(browser, origin, stats, username, password, *, expect_success):
    """Attempt sign-in in a clean context and assert success (200) or refusal (401)."""
    allowed = set() if expect_success else {("/api/login", 401)}
    page = make_page(browser, origin, stats, allowed_statuses=allowed)
    try:
        site["open_page"](page, "/components?login=1")
        dialog = page.locator(".swan-sign-in")
        expect(dialog).to_be_visible()
        dialog.locator('input[name="username"]').fill(username)
        dialog.locator('input[name="password"]').fill(password)
        with page.expect_response(
            lambda r: urlsplit(r.url).path == "/api/login" and r.request.method == "POST"
        ) as reply:
            dialog.get_by_role("button", name="登录", exact=True).click()
        if expect_success:
            assert reply.value.status == 200
            expect(page).to_have_url("/dashboard")
            expect(page.locator(".ws-me h1")).to_be_visible()
            site["logout"](page, ".ws-user")
        else:
            assert reply.value.status == 401
            expect(dialog.locator('[role="alert"]')).to_have_text(LOGIN_ERROR)
    finally:
        page.context.close()


def assert_code_rejected(dialog):
    """Assert clear invitation rejection message, invalid state, focus and editability."""
    alert = dialog.locator('.swan-sign-in-error[role="alert"]')
    expect(alert).to_be_visible()
    expect(alert).to_have_text(INVITE_ERROR)
    inv_input = dialog.locator('input[name="invitation"]')
    expect(inv_input).to_have_attribute("aria-invalid", "true")
    expect(inv_input).to_be_focused()
    assert not inv_input.is_disabled()
    assert inv_input.get_attribute("readonly") is None
    expect(dialog.get_by_role("button", name="注册并登录", exact=True)).to_be_enabled()


def recover_with_valid_code(page, dialog, valid_code):
    """Replace invitation input in an existing dialog, confirm alert clears and submit."""
    inv_input = dialog.locator('input[name="invitation"]')
    inv_input.fill("")
    expect(dialog.locator('.swan-sign-in-error[role="alert"]')).to_have_count(0)
    inv_input.fill(valid_code)
    with page.expect_response(
        lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
    ) as reply:
        dialog.get_by_role("button", name="注册并登录", exact=True).click()
    assert reply.value.status == 200
    expect(page).to_have_url("/dashboard")
    expect(page.locator(".ws-me h1")).to_be_visible()


def exercise(browser, origin, private_tmp):
    stats = {"errors": [], "server_5xx": 0, "browser_errors": 0, "expected_4xx": 0}
    layout_checks = []

    admin = make_page(browser, origin, stats)
    try:
        # Step 0: Admin sign-in and switch to invite-only registration mode.
        site["open_page"](admin, "/admin#settings")
        site["submit"](admin, admin.get_by_role("button", name="以演示站长身份体验"), "/api/login")
        expect(admin.locator(".ops-demo")).to_have_text("演示环境")
        expect(admin.locator(".ops-config")).to_be_visible()

        base_users = admin_user_total(admin)
        set_invite_only_mode(admin, True)
        dialog = open_invitation_dialog(admin)
        expect(dialog.locator(".iv-meta b")).to_have_text("可用名额 0")
        layout_checks.append(("admin-dialog-1440", check_layout(admin, 'dialog[aria-label="管理邀请码"]', "admin-1440")))
        print(f"PASS setup: invite-only enabled, baseline_users={base_users}, initial_seats=0")

        # ------------------------------------------------------------------
        # Scenario 1: Last seat (quota=1) dual-context concurrent submission
        # ------------------------------------------------------------------
        batch_1, code_1, seats_1 = issue_batch(admin, dialog, capacity=1, days=1)
        assert seats_1 == 1

        ctx_a = make_page(browser, origin, stats, mobile=False, allowed_statuses={("/api/register", 403)})
        ctx_b = make_page(browser, origin, stats, mobile=True, allowed_statuses={("/api/register", 403)})
        try:
            dlg_a = open_register_dialog(ctx_a)
            dlg_b = open_register_dialog(ctx_b)
            layout_checks.append(("register-1440", check_layout(ctx_a, ".swan-sign-in", "register-1440")))
            layout_checks.append(("register-390", check_layout(ctx_b, ".swan-sign-in", "register-390")))

            user_a, pass_a = synthetic_credentials()
            user_b, pass_b = synthetic_credentials()
            fill_register_form(dlg_a, user_a, pass_a, code_1)
            fill_register_form(dlg_b, user_b, pass_b, code_1)

            held = []
            outcomes = {}

            def hold(label):
                def _handler(route):
                    if route.request.method == "POST":
                        held.append((label, route))
                    else:
                        route.continue_()
                return _handler

            def capture(label):
                def _on_resp(response):
                    if urlsplit(response.url).path == "/api/register" and response.request.method == "POST":
                        outcomes[label] = {
                            "status": response.status,
                            "elapsed_ms": round((time.perf_counter() - release_ts[0]) * 1000, 1),
                        }
                return _on_resp

            release_ts = [0.0]
            ctx_a.on("response", capture("A"))
            ctx_b.on("response", capture("B"))
            ctx_a.route("**/api/register", hold("A"), times=1)
            ctx_b.route("**/api/register", hold("B"), times=1)

            dlg_a.get_by_role("button", name="注册并登录", exact=True).click()
            deadline = time.perf_counter() + 10.0
            while len(held) < 1 and time.perf_counter() < deadline:
                ctx_a.wait_for_timeout(25)
            assert len(held) == 1, "Context A register request did not reach barrier"

            dlg_b.get_by_role("button", name="注册并登录", exact=True).click()
            deadline = time.perf_counter() + 10.0
            while len(held) < 2 and time.perf_counter() < deadline:
                ctx_b.wait_for_timeout(25)
            assert len(held) == 2, "Context B register request did not reach barrier"

            # Release both in-flight requests back-to-back to exercise real concurrency.
            release_ts[0] = time.perf_counter()
            for _, route in held:
                route.continue_()

            deadline = time.perf_counter() + 15.0
            while len(outcomes) < 2 and time.perf_counter() < deadline:
                ctx_a.wait_for_timeout(30)
            assert len(outcomes) == 2, "Did not receive both concurrent registration responses"

            statuses = [outcomes["A"]["status"], outcomes["B"]["status"]]
            success_count = statuses.count(200)
            failure_count = statuses.count(403)
            assert success_count == 1 and failure_count == 1, f"unexpected concurrent statuses: {statuses}"

            winner_label = "A" if outcomes["A"]["status"] == 200 else "B"
            loser_label = "B" if winner_label == "A" else "A"
            winner_page, winner_creds = (ctx_a, (user_a, pass_a)) if winner_label == "A" else (ctx_b, (user_b, pass_b))
            loser_page, loser_dlg, loser_creds = (
                (ctx_b, dlg_b, (user_b, pass_b)) if loser_label == "B" else (ctx_a, dlg_a, (user_a, pass_a))
            )

            expect(winner_page).to_have_url("/dashboard")
            expect(winner_page.locator(".ws-me h1")).to_be_visible()
            assert_code_rejected(loser_dlg)
            layout_checks.append(
                (f"register-error-{loser_label}", check_layout(loser_page, ".swan-sign-in", f"register-error-{loser_label}"))
            )

            # Confirm loser form clears alert on edit and stays usable.
            loser_dlg.locator('input[name="invitation"]').fill("")
            expect(loser_dlg.locator('.swan-sign-in-error[role="alert"]')).to_have_count(0)

            # Admin verifies seats == 0, batch == 1 / 1 名额已满, users == base + 1.
            ledger_1 = refresh_batches(admin, dialog)
            assert ledger_1["seats"] == 0
            expect(dialog.locator(".iv-meta b")).to_have_text("可用名额 0")
            row_1 = dialog.locator(f'.iv-line[data-batch="{batch_1}"]')
            expect(row_1).to_contain_text("1 / 1")
            expect(row_1).to_contain_text("名额已满")
            expect(row_1.locator(f'[data-iv-revoke="{batch_1}"]')).to_have_count(0)
            assert admin_user_total(admin) == base_users + 1

            # Winner logs out and signs back in with new credentials.
            site["logout"](winner_page, ".ws-user")
            verify_login_result(browser, origin, stats, *winner_creds, expect_success=True)

            # Loser credentials must fail sign-in (no phantom account created).
            verify_login_result(browser, origin, stats, *loser_creds, expect_success=False)

            # Sequential retry on the already-exhausted code must also fail cleanly.
            ctx_seq = make_page(browser, origin, stats, allowed_statuses={("/api/register", 403)})
            try:
                dlg_seq = open_register_dialog(ctx_seq)
                user_seq, pass_seq = synthetic_credentials()
                fill_register_form(dlg_seq, user_seq, pass_seq, code_1)
                with ctx_seq.expect_response(
                    lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
                ) as seq_reply:
                    dlg_seq.get_by_role("button", name="注册并登录", exact=True).click()
                assert seq_reply.value.status == 403
                assert_code_rejected(dlg_seq)
                assert admin_user_total(admin) == base_users + 1
            finally:
                ctx_seq.context.close()
            verify_login_result(browser, origin, stats, user_seq, pass_seq, expect_success=False)

            print(
                f"PASS scenario 1 (last seat quota=1 concurrent race + sequential retry): "
                f"success={success_count}, fail={failure_count}, "
                f"A={outcomes['A']['status']}({outcomes['A']['elapsed_ms']}ms), "
                f"B={outcomes['B']['status']}({outcomes['B']['elapsed_ms']}ms), "
                f"remaining_seats=0, sequential_retry=403, users_delta=+1"
            )
        finally:
            ctx_a.context.close()
            ctx_b.context.close()

        # ------------------------------------------------------------------
        # Scenario 2: Expired invitation code (constructed expiry timestamp)
        # ------------------------------------------------------------------
        batch_exp, code_exp, seats_exp = issue_batch(admin, dialog, capacity=1, days=1)
        assert seats_exp == 1
        backdate_batch_expiry(private_tmp, batch_exp)
        ledger_exp = refresh_batches(admin, dialog)
        assert ledger_exp["seats"] == 0
        row_exp = dialog.locator(f'.iv-line[data-batch="{batch_exp}"]')
        expect(row_exp).to_contain_text("0 / 1")
        expect(row_exp).to_contain_text("已过期")
        expect(row_exp.locator(f'[data-iv-revoke="{batch_exp}"]')).to_have_count(0)

        ctx_exp = make_page(browser, origin, stats, allowed_statuses={("/api/register", 403)})
        try:
            dlg_exp = open_register_dialog(ctx_exp)
            user_exp, pass_exp = synthetic_credentials()
            fill_register_form(dlg_exp, user_exp, pass_exp, code_exp)
            with ctx_exp.expect_response(
                lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
            ) as reply:
                dlg_exp.get_by_role("button", name="注册并登录", exact=True).click()
            assert reply.value.status == 403
            assert_code_rejected(dlg_exp)
            assert admin_user_total(admin) == base_users + 1
            verify_login_result(browser, origin, stats, user_exp, pass_exp, expect_success=False)

            # Recover in the same form by replacing with a fresh valid code.
            batch_rec2, code_rec2, _ = issue_batch(admin, dialog, capacity=1, days=1)
            recover_with_valid_code(ctx_exp, dlg_exp, code_rec2)
            assert admin_user_total(admin) == base_users + 2
            ledger_rec2 = refresh_batches(admin, dialog)
            assert ledger_rec2["seats"] == 0
            expect(dialog.locator(f'.iv-line[data-batch="{batch_rec2}"]')).to_contain_text("名额已满")
            site["logout"](ctx_exp, ".ws-user")
            print("PASS scenario 2 (expired code): rejected=403, admin_status=已过期, users_unchanged=True, recovery=200")
        finally:
            ctx_exp.context.close()

        # ------------------------------------------------------------------
        # Scenario 3: Revoked invitation code
        # ------------------------------------------------------------------
        batch_rev, code_rev, seats_rev = issue_batch(admin, dialog, capacity=1, days=1)
        assert seats_rev == 1
        ledger_rev = revoke_batch(admin, dialog, batch_rev)
        assert ledger_rev["seats"] == 0

        ctx_rev = make_page(browser, origin, stats, allowed_statuses={("/api/register", 403)})
        try:
            dlg_rev = open_register_dialog(ctx_rev)
            user_rev, pass_rev = synthetic_credentials()
            fill_register_form(dlg_rev, user_rev, pass_rev, code_rev)
            with ctx_rev.expect_response(
                lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
            ) as reply:
                dlg_rev.get_by_role("button", name="注册并登录", exact=True).click()
            assert reply.value.status == 403
            assert_code_rejected(dlg_rev)
            assert admin_user_total(admin) == base_users + 2
            verify_login_result(browser, origin, stats, user_rev, pass_rev, expect_success=False)

            # Recover in the same form with a fresh valid code.
            batch_rec3, code_rec3, _ = issue_batch(admin, dialog, capacity=1, days=1)
            recover_with_valid_code(ctx_rev, dlg_rev, code_rec3)
            assert admin_user_total(admin) == base_users + 3
            ledger_rec3 = refresh_batches(admin, dialog)
            assert ledger_rec3["seats"] == 0
            expect(dialog.locator(f'.iv-line[data-batch="{batch_rec3}"]')).to_contain_text("名额已满")
            site["logout"](ctx_rev, ".ws-user")
            print("PASS scenario 3 (revoked code): rejected=403, admin_status=已撤回, users_unchanged=True, recovery=200")
        finally:
            ctx_rev.context.close()

        # ------------------------------------------------------------------
        # Scenario 4: Malformed invitation codes + in-place recovery (390px)
        # ------------------------------------------------------------------
        ctx_bad = make_page(browser, origin, stats, mobile=True, allowed_statuses={("/api/register", 403)})
        try:
            dlg_bad = open_register_dialog(ctx_bad)
            user_bad, pass_bad = synthetic_credentials()
            fill_register_form(dlg_bad, user_bad, pass_bad, None)

            # 4a: Empty invitation code blocked by client-side required validation (0 requests).
            empty_requests = []
            ctx_bad.on(
                "request",
                lambda req: empty_requests.append(req.method)
                if urlsplit(req.url).path == "/api/register"
                else None,
            )
            dlg_bad.get_by_role("button", name="注册并登录", exact=True).click()
            ctx_bad.wait_for_timeout(150)
            assert len(empty_requests) == 0, "empty invite should not trigger /api/register"
            assert dlg_bad.locator('input[name="invitation"]').evaluate("el => el.validity.valueMissing") is True
            assert admin_user_total(admin) == base_users + 3

            # 4b: Too short + illegal characters.
            dlg_bad.locator('input[name="invitation"]').fill("!@#12")
            with ctx_bad.expect_response(
                lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
            ) as reply_short:
                dlg_bad.get_by_role("button", name="注册并登录", exact=True).click()
            assert reply_short.value.status == 403
            assert_code_rejected(dlg_bad)
            assert admin_user_total(admin) == base_users + 3

            # 4c: 20-char formatted non-existent string.
            dlg_bad.locator('input[name="invitation"]').fill("AAAAA-BBBBB-CCCCC-DDDDD")
            expect(dlg_bad.locator('.swan-sign-in-error[role="alert"]')).to_have_count(0)
            with ctx_bad.expect_response(
                lambda r: urlsplit(r.url).path == "/api/register" and r.request.method == "POST"
            ) as reply_fake:
                dlg_bad.get_by_role("button", name="注册并登录", exact=True).click()
            assert reply_fake.value.status == 403
            assert_code_rejected(dlg_bad)
            layout_checks.append(("register-bad-390", check_layout(ctx_bad, ".swan-sign-in", "register-bad-390")))
            assert admin_user_total(admin) == base_users + 3
            verify_login_result(browser, origin, stats, user_bad, pass_bad, expect_success=False)

            # 4d: Direct in-place recovery with a valid code + re-login check.
            batch_rec4, code_rec4, _ = issue_batch(admin, dialog, capacity=1, days=1)
            recover_with_valid_code(ctx_bad, dlg_bad, code_rec4)
            assert admin_user_total(admin) == base_users + 4
            ledger_rec4 = refresh_batches(admin, dialog)
            assert ledger_rec4["seats"] == 0
            expect(dialog.locator(f'.iv-line[data-batch="{batch_rec4}"]')).to_contain_text("名额已满")
            site["logout"](ctx_bad, ".ws-user")
            verify_login_result(browser, origin, stats, user_bad, pass_bad, expect_success=True)
            print(
                "PASS scenario 4 (malformed codes): empty_blocked=client(0 req), "
                "short_illegal=403, nonexistent_20char=403, users_unchanged=True, recovery=200, relogin=200"
            )
        finally:
            ctx_bad.context.close()

        # ------------------------------------------------------------------
        # Scenario 5: Responsive admin dialog (390px & 1440px), cleanup, errors
        # ------------------------------------------------------------------
        admin.set_viewport_size({"width": 390, "height": 844})
        admin.wait_for_timeout(100)
        layout_checks.append(("admin-dialog-390", check_layout(admin, 'dialog[aria-label="管理邀请码"]', "admin-390")))
        admin.set_viewport_size({"width": 1440, "height": 960})
        admin.wait_for_timeout(100)
        layout_checks.append(("admin-dialog-list-1440", check_layout(admin, 'dialog[aria-label="管理邀请码"]', "admin-list-1440")))

        dialog.locator('header button[aria-label="关闭"]').click()
        expect(dialog).to_have_count(0)
        set_invite_only_mode(admin, False)
        site["logout"](admin, ".ops-profile")
        expect(admin.get_by_role("button", name="以演示站长身份体验")).to_be_visible()

        assert stats["server_5xx"] == 0, "unexpected 5xx responses"
        assert stats["browser_errors"] == 0, "unexpected browser exceptions"
        assert not stats["errors"], f"unexpected runtime issues count={len(stats['errors'])}"
        print(
            f"PASS scenario 5 (layout & hygiene): viewport_checks={len(layout_checks)}, "
            f"expected_4xx={stats['expected_4xx']}, server_5xx={stats['server_5xx']}, "
            f"browser_errors={stats['browser_errors']}, unexpected_errors={len(stats['errors'])}"
        )
    finally:
        admin.context.close()


def main():
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    with isolated_fixture() as (origin, private_tmp):
        print("Started isolated site fixture")
        with sync_playwright() as playwright:
            launch_opts = {
                "headless": True,
                "args": [
                    "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                    "--proxy-server=http://blocked.invalid",
                    f"--proxy-bypass-list=<-loopback>;{origin}",
                ],
            }
            fallback = resolve_chromium_executable(playwright)
            if fallback:
                launch_opts["executable_path"] = fallback
            with playwright.chromium.launch(**launch_opts) as browser:
                print("Browser chromium", browser.version)
                exercise(browser, origin, private_tmp)
    print("PASS all invitation acceptance checks and fixture shutdown")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        lines = [
            frame.lineno
            for frame in traceback.extract_tb(error.__traceback__)
            if Path(frame.filename).parent == Path(__file__).resolve().parent
        ]
        raise SystemExit(
            f"FAIL invitation verification at lines {lines[-5:]} ({type(error).__name__})"
        ) from None
