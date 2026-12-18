"""Owner-issued temporary login on a disposable loopback fixture only."""
import argparse
import importlib.util
import os
from pathlib import Path
import secrets
import traceback
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("recovery", HERE / "verify-recovery.py")
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


def response_for(page, endpoint, method="POST"):
    return page.expect_response(lambda r: urlsplit(r.url).path == endpoint and r.request.method == method)


def shot(page, folder, stem):
    recovery.check_no_overflow(page, stem)
    if folder:
        # Never take a picture of the issued password or populated login fields.
        assert not page.locator(".ma-temporary code").count()
        assert not page.locator("input[type=password]").evaluate_all("xs=>xs.some(x=>x.value)")
        page.screenshot(path=str(folder / (stem + ".png")), animations="disabled")


def owner_reset(browser, origin, errors, name, folder):
    admin_context, admin = recovery.create_page(browser, origin, errors)
    try:
        recovery.open_page(admin, "/admin")
        admin.get_by_role("button", name="以演示站长身份体验").click()
        expect(admin.locator(".ops-profile-name")).to_have_text("演示站长")
        admin.locator('#ops-navigation a[href="#users"]').click()
        admin.locator(".ops-grid-search input").fill(name)
        admin.get_by_role("button", name="查看用户 " + name, exact=True).click()
        modal = admin.locator(".ma-card")
        modal.get_by_role("radio", name="安全", exact=True).click()
        direct = modal.get_by_role("button", name="直接重置密码", exact=True)
        expect(direct).to_be_visible()
        shot(admin, folder, "owner-security")
        direct.click()
        form = modal.locator("form.ma-temporary")
        expect(form.locator('input[name=reason]:checked')).to_have_count(0)
        reason = form.get_by_role("radio", name="本人申请找回", exact=True)
        reason.focus()
        admin.keyboard.press("ArrowRight")
        expect(form.get_by_role("radio", name="疑似账号被盗", exact=True)).to_be_checked()
        admin.keyboard.press("ArrowLeft")
        expect(reason).to_be_checked()
        form.locator("input[name=identity]").check()
        form.locator("input[name=impact]").check()
        assert form.locator('input[type=checkbox]').evaluate_all("""boxes => boxes.length === 2 &&
            boxes.every(el => ['::before','::after'].filter(pseudo => {
              const style = getComputedStyle(el,pseudo)
              return !['none','normal'].includes(style.content) && style.display !== 'none'
            }).length === 1)""")
        shot(admin, folder, "owner-confirm")
        with response_for(admin, "/api/admin/member", "PATCH") as result:
            form.get_by_role("button", name="确认重置密码", exact=True).click()
        assert result.value.status == 200
        receipt = modal.locator(".ma-temporary code")
        expect(receipt).to_be_visible()
        assert receipt.text_content() == "123456"
        modal.get_by_role("button", name="已保存，清除显示", exact=True).click()
        expect(receipt).to_have_count(0)
        modal.get_by_role("radio", name="概览", exact=True).click()
        modal.get_by_role("radio", name="安全", exact=True).click()
        expect(direct).to_be_visible()
        expect(receipt).to_have_count(0)
        print("PASS owner confirmed and cleared the one-time display")
    finally:
        admin_context.close()


def signed_out(page):
    assert page.evaluate("""async () => {
      const res=await fetch('/api/me',{cache:'no-store'})
      return res.ok && (await res.json()).user===null
    }""")


def verify(browser, origin, folder):
    errors = []
    recovery.owner_enable_registration(browser, origin, errors)
    stale, prior = recovery.create_page(browser, origin, errors, allowed_status={("/api/desk",401)})
    client, page = recovery.create_page(browser, origin, errors, mobile=True, dark=True,
                                         allowed_status={("/api/login",401)})
    try:
        name = "reset_" + secrets.token_hex(4)
        password = secrets.token_urlsafe(20)
        replacement = secrets.token_urlsafe(20)
        recovery.register_synthetic_user(prior, name, password)
        owner_reset(browser, origin, errors, name, folder)
        signed_out(prior)
        recovery.login_via_dialog(page, name, password, expect_ok=False)
        dialog = recovery.open_sign_in_dialog(page)
        dialog.locator('input[name=username]').fill(name)
        dialog.locator('input[name=password]').fill("123456")
        with response_for(page, "/api/login") as login:
            dialog.get_by_role("button", name="登录", exact=True).click()
        assert login.value.status == 200 and not login.value.header_value("set-cookie")
        reply = login.value.json()
        assert set(reply) == {"passwordChangeRequired", "grant", "expiresAt"} and reply["passwordChangeRequired"] is True
        form = dialog.locator("form.swan-temporary")
        expect(form).to_be_visible()
        signed_out(page)
        expect(dialog.locator("input[name=username]")).to_have_count(0)
        expect(form.locator("input[name=password]")).to_be_focused()
        assert page.evaluate("""value => ![location.href, document.body.innerHTML, JSON.stringify(localStorage),
                     JSON.stringify(sessionStorage)].some(text=>text.includes(value))""", reply["grant"])
        shot(page, folder, "member-new-password")
        form.locator("input[name=password]").fill(replacement)
        form.locator("input[name=again]").fill(replacement + "x")
        submit = form.get_by_role("button", name="保存新密码", exact=True)
        submit.click()
        expect(form.get_by_role("alert")).to_be_visible()
        form.locator("input[name=again]").fill(replacement)
        with response_for(page, "/api/reset") as changed:
            submit.click()
        assert changed.value.status == 200 and not changed.value.header_value("set-cookie")
        assert changed.value.json() == {"ok": True}
        expect(dialog.locator(".swan-sign-in-result[role=status]")).to_be_visible()
        expect(dialog.locator("input[name=password]")).to_have_value("")
        signed_out(page)
        shot(page, folder, "member-relogin")
        print("PASS old session, old password, restricted challenge and mandatory relogin")
        recovery.login_via_dialog(page, name, "123456", expect_ok=False)
        recovery.login_via_dialog(page, name, replacement)
        expect(page.locator(".ws-me h1")).to_contain_text(name)
        print("PASS temporary password spent and replacement signs in")
        assert not errors
    finally:
        client.close()
        stale.close()


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots-dir", type=Path)
    folder = parser.parse_args().screenshots_dir
    if folder:
        folder = folder.resolve()
        if folder.is_relative_to(recovery.ROOT):
            raise SystemExit("Choose a fresh folder outside the repository")
        folder.mkdir(parents=True, exist_ok=False)
    for flag in ("DEBUG", "PWDEBUG"):
        os.environ.pop(flag, None)
    with recovery.HELPER.fixture() as origin:
        with sync_playwright() as pw, recovery.launch_chromium(pw, origin) as browser:
            verify(browser, origin, folder)
    print("PASS temporary login and fixture shutdown")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Page selectors and Playwright call logs can contain form values.
        lines = [frame.lineno for frame in traceback.extract_tb(error.__traceback__)
                 if Path(frame.filename).resolve().parent == HERE]
        raise SystemExit(f"FAIL temporary login at lines {lines[-5:]} ({type(error).__name__})") from None
