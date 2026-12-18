"""Independent verification for offline draft recovery, conflicts and browser navigation.

Exercises only the disposable local site started by verify-browser.py with synthetic
accounts and synthetic drafts, and cleans up created drafts before shutdown.
"""
import argparse
import json
import os
import re
import runpy
import traceback
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


site = runpy.run_path(str(Path(__file__).with_name("verify-browser.py")))

TITLE_BASE = "合成离线草稿验收-Alpha"
CREDIT_A = "合成验收员A"
SEG_A = "[SYN-SEG-A] 基线云端已保存第一段内容"
SEG_B = "[SYN-SEG-B] 断网期间新增第二段内容"
SEG_B2 = "[SYN-SEG-B2] 重连保存后新增未同步段落"
SEG_LEAK = "[SYN-LEAK-CHECK-A] 账号隔离校验草稿"
SEG_REMOTE_V3 = "[SYN-REMOTE-V3] 另一窗口已保存的新修订"
SEG_LOCAL_CONFLICT = "[SYN-LOCAL-CONFLICT] 本页冲突待保留修改"
SEG_STALE_LOCAL = "[SYN-STALE-RECOVERY] 离线旧版本本地编辑"
SEG_REMOTE_V4 = "[SYN-REMOTE-V4] 另一窗口更新到第四版"
SEG_TAB_ONLY = "[SYN-TAB-ONLY] 仅留在原标签页的未同步内容"

CODE_A = "<section class='syn-card'>SYN-CODE-A</section>"
CODE_B = "<section class='syn-card'>SYN-CODE-A</section>\n<p>SYN-CODE-B</p>"
CODE_B2 = "<section class='syn-card'>SYN-CODE-A</section>\n<p>SYN-CODE-B</p>\n<footer>SYN-CODE-B2</footer>"

STORAGE_DENY_METHOD_SCRIPT = """(errorName) => {
    const deny = () => { throw new DOMException("Simulated storage restriction", errorName) }
    for (const method of ["getItem", "setItem", "removeItem", "clear", "key"]) {
        Storage.prototype[method] = deny
    }
}"""

STORAGE_DENY_ACCESSOR_SCRIPT = """(() => {
    const deny = () => { throw new DOMException("Simulated storage access denied", "SecurityError") }
    for (const prop of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, prop, { configurable: true, get: deny })
    }
})()"""


def new_isolated_page(browser, origin, errors, *, expected_statuses=(), init_script=None, init_arg=None):
    """Create a browser context restricted to the local fixture origin."""
    context = browser.new_context(
        base_url=origin,
        accept_downloads=False,
        reduced_motion="reduce",
        viewport={"width": 1440, "height": 960},
        color_scheme="light",
    )
    context.set_default_timeout(15000)

    def local_only(route):
        if route.request.url.startswith(origin + "/"):
            return route.continue_()
        errors.append("blocked off-site request")
        route.abort()

    def block_socket(socket):
        errors.append("blocked websocket")
        socket.close()

    expected = {(origin + path, status) for path, status in expected_statuses}

    def response_status(response):
        path = urlsplit(response.url).path
        if response.status >= 400 and (origin + path, response.status) not in expected:
            errors.append(f"unexpected {response.status} on {path}")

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
    if init_script:
        if init_arg is None:
            context.add_init_script(init_script)
        else:
            context.add_init_script(f"({init_script})({json.dumps(init_arg)})")
    context.on("serviceworker", lambda _: errors.append("unexpected service worker"))
    context.route("**/*", local_only)
    context.route_web_socket("**/*", block_socket)
    context.on("response", response_status)
    context.on("weberror", browser_error)
    return context.new_page()


def login_creator(page):
    site["open_page"](page, "/dashboard?lang=zh#works")
    expect(page.locator('head meta[name="swan-site-demo"]')).to_have_attribute("content", "1")
    site["submit"](page, page.get_by_role("button", name="体验创作者工作台", exact=True), "/api/login")
    expect(page.locator(".ws-me h1")).to_have_text("演示创作者")


def login_operator_then_dashboard(page):
    site["open_page"](page, "/admin")
    site["submit"](page, page.get_by_role("button", name="以演示站长身份体验"), "/api/login")
    expect(page.locator(".ops-profile-name")).to_have_text("演示站长")
    site["open_page"](page, "/dashboard?lang=zh#new")
    expect(page.locator(".we-page h1")).to_have_text("发布作品")


def editor_fields(page):
    return {
        "code": page.locator("#we-snippet"),
        "title": page.locator("label", has_text="作品名称").locator("input"),
        "description": page.locator("label", has_text="设计介绍").locator("textarea"),
        "credit": page.locator("label", has_text="公开署名").locator("input"),
        "save_btn": page.locator('.we-buttons button[value="save"]'),
        "autosave": page.get_by_role("switch", name="自动保存草稿"),
        "cloud_status": page.locator('.wl-saves small[role="status"]'),
        "local_cache": page.locator(".we-footer .wl-cache"),
        "footer_error": page.locator('.we-footer p[role="alert"].uc-error'),
        "back_btn": page.locator(".we-back"),
    }


def read_ui_state(page):
    f = editor_fields(page)
    cloud = f["cloud_status"].inner_text().strip() if f["cloud_status"].count() else ""
    version = f["cloud_status"].get_attribute("data-version") if f["cloud_status"].count() else None
    cache = f["local_cache"].inner_text().strip() if f["local_cache"].count() else ""
    cache_state = f["local_cache"].get_attribute("data-status") if f["local_cache"].count() else None
    err = f["footer_error"].inner_text().strip() if f["footer_error"].count() else ""
    autosave_checked = f["autosave"].get_attribute("aria-checked") if f["autosave"].count() else None
    autosave_disabled = f["autosave"].is_disabled() if f["autosave"].count() else None
    return {
        "hash": page.evaluate("location.hash"),
        "cloud_status": cloud,
        "cloud_version": version,
        "local_status": cache,
        "local_attr": cache_state,
        "footer_error": err,
        "autosave_checked": autosave_checked,
        "autosave_disabled": autosave_disabled,
    }


def session_draft_summary(page):
    """Inspect sessionStorage swan:studio:* keys without exposing account IDs."""
    return page.evaluate("""() => {
        try {
            const keys = []
            for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i)
                if (k && k.startsWith('swan:studio:')) {
                    const parts = k.split(':')
                    const scope = parts.slice(3).join(':')
                    const raw = sessionStorage.getItem(k) || ''
                    let parsed = null
                    try { parsed = JSON.parse(raw) } catch {}
                    keys.push({
                        scope,
                        has_title: !!parsed?.form?.title,
                        desc_markers: ['SYN-SEG-A','SYN-SEG-B','SYN-SEG-B2','SYN-LEAK-CHECK-A','SYN-STALE-RECOVERY','SYN-TAB-ONLY']
                            .filter(m => (parsed?.form?.description || '').includes(m)),
                        code_markers: ['SYN-CODE-A','SYN-CODE-B','SYN-CODE-B2']
                            .filter(m => (parsed?.form?.code || '').includes(m)),
                        version: parsed?.version ?? null,
                    })
                }
            }
            return { ok: true, count: keys.length, keys }
        } catch (err) {
            return { ok: false, error: err && err.name ? err.name : 'Error', count: 0, keys: [] }
        }
    }""")


def save_draft_expect_ok(page):
    f = editor_fields(page)
    with page.expect_response(lambda r: urlsplit(r.url).path == "/api/studio" and r.request.method == "POST") as info:
        f["save_btn"].click()
    assert info.value.status == 200 and info.value.header_value("x-swan-handler") == "node"
    body = info.value.json()
    assert isinstance(body.get("id"), str) and body["id"].startswith("sw-")
    assert isinstance(body.get("version"), int)
    return body


def goto_dashboard(page, hash_part):
    """Navigate to /dashboard?lang=zh#<hash_part>, handling same-document hash transitions."""
    current = urlsplit(page.url)
    target_hash = "#" + hash_part.lstrip("#")
    if current.path == "/dashboard":
        if current.fragment == hash_part.lstrip("#"):
            page.reload(wait_until="domcontentloaded")
        else:
            page.evaluate("h => { location.hash = h }", target_hash)
    else:
        site["open_page"](page, f"/dashboard?lang=zh{target_hash}")


def delete_synthetic_drafts(page, work_ids):
    """Clean up synthetic drafts created during verification via same-origin studio API."""
    if not work_ids:
        return 0
    # Cleaner uses a fresh context, so sign in as creator first.
    login_creator(page)
    removed = page.evaluate("""async ids => {
        const deskRes = await fetch('/api/desk?optional=1', { cache: 'no-store' })
        if (!deskRes.ok) return -1
        const desk = await deskRes.json()
        const account = desk?.user?.id
        if (!account) return -1
        const map = new Map((desk.works || []).map(w => [w.id, w.version]))
        let count = 0
        for (const id of ids) {
            const version = map.get(id)
            if (version === undefined) continue
            const res = await fetch('/api/studio', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Swan-Account': account },
                body: JSON.stringify({ action: 'delete', id, version }),
                cache: 'no-store',
            })
            if (res.ok) count++
        }
        return count
    }""", list(dict.fromkeys(work_ids)))
    # Reload works list and confirm synthetic title no longer appears.
    page.reload(wait_until="domcontentloaded")
    expect(page.locator(".ws-me h1")).to_have_text("演示创作者")
    expect(page.locator(".ws-work", has_text=TITLE_BASE)).to_have_count(0)
    return removed


def scenario_main_flow(browser, origin, created_ids, report):
    """Scenario 1: Two synthetic segments across offline -> reconnect -> reload -> back -> account switch."""
    errors = []
    page = new_isolated_page(browser, origin, errors)
    steps = []
    browser_navigation = None
    work_id = None
    completed = False
    try:
        login_creator(page)
        page.locator(".ws-publish").click()
        expect(page.locator(".we-page h1")).to_have_text("发布作品")
        expect(page).to_have_url(re.compile(r"#new$"))

        f = editor_fields(page)
        # Step 1: Input Segment A and verify local cache before first cloud save.
        f["title"].fill(TITLE_BASE)
        f["description"].fill(SEG_A)
        f["code"].fill(CODE_A)
        f["credit"].fill(CREDIT_A)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        expect(f["local_cache"]).to_have_text("临时副本已保留在当前标签页")
        expect(f["cloud_status"]).to_contain_text("有未保存的修改")
        steps.append(("1. 输入分段A(未云端保存)", read_ui_state(page), session_draft_summary(page)))

        # Step 2: Save baseline v1 to cloud.
        saved_v1 = save_draft_expect_ok(page)
        work_id = saved_v1["id"]
        created_ids.append(work_id)
        expect(page).to_have_url(re.compile(rf"#edit={re.escape(work_id)}$"))
        expect(f["cloud_status"]).to_have_attribute("data-version", "1")
        expect(f["cloud_status"]).to_contain_text("已保存到工作台")
        expect(f["local_cache"]).to_have_count(0)
        assert session_draft_summary(page)["count"] == 0
        # Turn on autosave to observe offline/reconnect autosave interaction.
        f["autosave"].click()
        expect(f["autosave"]).to_have_attribute("aria-checked", "true")
        steps.append(("2. 云端保存基线v1并开启自动保存", read_ui_state(page), session_draft_summary(page)))

        # Step 3: Go offline and append Segment B.
        page.context.set_offline(True)
        f["description"].fill(SEG_A + "\n" + SEG_B)
        f["code"].fill(CODE_B)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        expect(f["local_cache"]).to_have_text("临时副本已保留在当前标签页")
        expect(f["cloud_status"]).to_contain_text("有未保存的修改")
        expect(f["cloud_status"]).to_have_attribute("data-version", "1")
        steps.append(("3. 断网后输入分段B(尚未触发云端保存)", read_ui_state(page), session_draft_summary(page)))

        # Trigger save while offline (explicit save click).
        f["save_btn"].click()
        expect(f["footer_error"]).to_have_text("暂时无法完成，请重试")
        # Observe whether .wl-cache is hidden by footer_error while sessionStorage retains draft.
        offline_fail_ui = read_ui_state(page)
        offline_fail_storage = session_draft_summary(page)
        assert offline_fail_storage["count"] == 1
        assert "SYN-SEG-A" in offline_fail_storage["keys"][0]["desc_markers"]
        assert "SYN-SEG-B" in offline_fail_storage["keys"][0]["desc_markers"]
        assert offline_fail_ui["cloud_version"] == "1"
        steps.append(("4. 断网触发保存失败", offline_fail_ui, offline_fail_storage))

        # Step 4: Reconnect online and check whether autosave auto-retries after error.
        page.context.set_offline(False)
        page.wait_for_timeout(3600)
        after_reconnect_wait = read_ui_state(page)
        steps.append(("5. 恢复在线等待3.6s(核查自动保存是否自愈)", after_reconnect_wait, session_draft_summary(page)))

        # Manually save after reconnect and verify v2 synced.
        saved_v2 = save_draft_expect_ok(page)
        assert saved_v2["id"] == work_id and saved_v2["version"] == 2
        expect(f["cloud_status"]).to_have_attribute("data-version", "2")
        expect(f["cloud_status"]).to_contain_text("已保存到工作台")
        expect(f["footer_error"]).to_have_count(0)
        expect(f["local_cache"]).to_have_count(0)
        assert session_draft_summary(page)["count"] == 0
        steps.append(("6. 重连后手动保存成功v2", read_ui_state(page), session_draft_summary(page)))

        # Step 5: Add unsaved Segment B2, then reload tab to verify beforeunload + same-tab recovery.
        f["description"].fill(SEG_A + "\n" + SEG_B + "\n" + SEG_B2)
        f["code"].fill(CODE_B2)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        steps.append(("7. 输入未同步分段B2(准备刷新)", read_ui_state(page), session_draft_summary(page)))

        reload_dialogs = []

        def on_reload_dialog(dialog):
            reload_dialogs.append(dialog.type)
            dialog.accept()

        page.once("dialog", on_reload_dialog)
        page.reload(wait_until="domcontentloaded")
        restore_dialog = page.locator('dialog[open][aria-label="恢复编辑"]')
        expect(restore_dialog).to_be_visible()
        expect(restore_dialog).to_contain_text("此标签页有未保存的编辑内容。")
        # Underlying form still shows cloud v2 until user clicks restore.
        assert SEG_B2 not in f["description"].input_value()
        assert SEG_B in f["description"].input_value()
        restore_dialog.get_by_role("button", name="恢复编辑", exact=True).click()
        expect(restore_dialog).to_have_count(0)
        expect(f["description"]).to_have_value(SEG_A + "\n" + SEG_B + "\n" + SEG_B2)
        expect(f["code"]).to_have_value(CODE_B2)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        expect(f["cloud_status"]).to_contain_text("有未保存的修改")
        expect(f["cloud_status"]).to_have_attribute("data-version", "2")
        steps.append(("8. 页面刷新并点击恢复编辑", {**read_ui_state(page), "reload_dialogs": reload_dialogs}, session_draft_summary(page)))

        # Step 6: Compare in-page back button vs browser back.
        f["back_btn"].click()
        leave_dialog = page.locator('dialog[open][aria-label="放弃尚未保存的修改？"]')
        expect(leave_dialog).to_be_visible()
        leave_dialog.get_by_role("button", name="继续编辑", exact=True).click()
        expect(leave_dialog).to_have_count(0)
        expect(f["description"]).to_have_value(SEG_A + "\n" + SEG_B + "\n" + SEG_B2)

        cdp = page.context.new_cdp_session(page)
        nav_before = cdp.send("Page.getNavigationHistory")
        nav_entries_before = [
            urlsplit(e.get("url", "")).path + ("#" + urlsplit(e.get("url", "")).fragment if urlsplit(e.get("url", "")).fragment else "")
            for e in nav_before.get("entries", [])
        ]
        history_len_before = page.evaluate("history.length")

        back_dialogs = []

        def on_back_dialog(dialog):
            back_dialogs.append(dialog.type)
            dialog.accept()

        page.on("dialog", on_back_dialog)
        back_attempts = []
        try:
            for attempt in range(1, 8):
                page.evaluate("history.back()")
                page.wait_for_timeout(450)
                cur_hash = page.evaluate("location.hash")
                cur_nav = cdp.send("Page.getNavigationHistory")
                back_attempts.append({
                    "attempt": attempt,
                    "hash": cur_hash,
                    "cdp_index": cur_nav.get("currentIndex"),
                    "modal_dialogs": page.locator("dialog[open]").count(),
                    "native_dialogs": list(back_dialogs),
                })
                if cur_hash == "#works":
                    break
        finally:
            page.remove_listener("dialog", on_back_dialog)

        final_back_hash = page.evaluate("location.hash")
        back_open_dialogs = page.locator("dialog[open]").count()
        back_storage = session_draft_summary(page)
        reached_works = final_back_hash == "#works"
        same_doc_verified = ["in_page_back_leave_dialog_and_cancel"]
        same_doc_limitations = []
        if history_len_before > len(nav_entries_before):
            same_doc_limitations.append(
                f"joint_history_longer_than_top_entries (history.length={history_len_before}, top_entries={len(nav_entries_before)})"
            )
        if reached_works:
            same_doc_verified.append("history_back_reached_works")
            assert back_storage["count"] == 1
            assert "SYN-SEG-B2" in back_storage["keys"][0]["desc_markers"]
            same_doc_verified.append("local_draft_retained_after_history_back")
            if len(back_attempts) > 1:
                same_doc_limitations.append(
                    f"history_back_needed_{len(back_attempts)}_calls_to_leave_edit (iframe srcDoc or duplicate history entry)"
                )
            if not back_dialogs and back_open_dialogs == 0:
                same_doc_limitations.append("same_document_hash_back_does_not_trigger_beforeunload_or_modal")
        else:
            same_doc_limitations.append(
                f"history_back_did_not_leave_edit_after_{len(back_attempts)}_calls (final_hash={final_back_hash or 'empty'})"
            )

        steps.append(("9. 浏览器返回(history.back)实测", {
            "history_length_before": history_len_before,
            "cdp_index_before": nav_before.get("currentIndex"),
            "cdp_entries_before": nav_entries_before,
            "attempts": back_attempts,
            "reached_works": reached_works,
            "final_hash": final_back_hash,
            "native_dialogs": back_dialogs,
            "modal_dialogs": back_open_dialogs,
            "verified": list(same_doc_verified),
            "browser_limitations": list(same_doc_limitations),
        }, back_storage))

        # If we reached #works, go forward back into the editor and confirm draft recovery dialog still rescues the edit.
        if reached_works:
            page.evaluate("history.forward()")
            expect(page).to_have_url(re.compile(rf"#edit={re.escape(work_id)}$"))
            expect(restore_dialog).to_be_visible()
            restore_dialog.get_by_role("button", name="恢复编辑", exact=True).click()
            expect(f["description"]).to_have_value(SEG_A + "\n" + SEG_B + "\n" + SEG_B2)
            expect(f["local_cache"]).to_have_attribute("data-status", "cached")
            forward_verified = [
                "history_forward_returned_to_edit",
                "restore_dialog_recovered_unsaved_draft",
            ]
            same_doc_verified.extend(forward_verified)
            forward_recovery_status = "verified"
            skipped_forward_recovery = {"skipped": False, "reason": None}
            steps.append(("10. 浏览器前进重进并恢复草稿", {
                **read_ui_state(page),
                "forward_recovery_status": forward_recovery_status,
                "verified": forward_verified,
                "browser_limitations": [],
                "skipped_forward_recovery": skipped_forward_recovery,
            }, session_draft_summary(page)))
        else:
            forward_recovery_status = "skipped"
            skipped_forward_recovery = {
                "skipped": True,
                "reason": f"history.back() stayed on {final_back_hash or 'empty'} after {len(back_attempts)} calls; did not reach #works",
            }
            steps.append(("10. 浏览器返回未离开编辑页(跳过前进恢复)", {
                **read_ui_state(page),
                "forward_recovery_status": forward_recovery_status,
                "verified": [],
                "browser_limitations": list(same_doc_limitations),
                "skipped_forward_recovery": skipped_forward_recovery,
            }, session_draft_summary(page)))

        # Also test cross-page browser back: open /components -> navigate to /dashboard?lang=zh#edit=<id> -> restore -> go_back().
        def accept_any(dialog):
            dialog.accept()

        page.on("dialog", accept_any)
        try:
            site["open_page"](page, "/components")
        finally:
            page.remove_listener("dialog", accept_any)
        site["open_page"](page, f"/dashboard?lang=zh#edit={work_id}")
        expect(restore_dialog).to_be_visible()
        restore_dialog.get_by_role("button", name="恢复编辑", exact=True).click()
        expect(f["description"]).to_have_value(SEG_A + "\n" + SEG_B + "\n" + SEG_B2)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        cross_dialogs = []

        def on_cross_dialog(dialog):
            cross_dialogs.append(dialog.type)
            dialog.accept()

        page.on("dialog", on_cross_dialog)
        cross_back_attempts = []
        try:
            for attempt in range(1, 5):
                page.evaluate("history.back()")
                page.wait_for_timeout(600)
                cur_path = urlsplit(page.url).path
                cross_back_attempts.append({"attempt": attempt, "path": cur_path, "dialogs": list(cross_dialogs)})
                if cur_path == "/components":
                    break
        finally:
            page.remove_listener("dialog", on_cross_dialog)
        cross_storage = session_draft_summary(page)
        cross_final_path = urlsplit(page.url).path
        reached_components = cross_final_path == "/components"
        beforeunload_triggered = "beforeunload" in cross_dialogs
        draft_retained_cross = (
            cross_storage["count"] >= 1
            and any("SYN-SEG-B2" in k["desc_markers"] for k in cross_storage["keys"])
        )
        cross_verified = ["reopen_edit_and_restore_draft"]
        cross_limitations = []
        if reached_components:
            cross_verified.append("cross_page_history_back_reached_components")
            assert draft_retained_cross, "local draft lost after cross-page browser back"
            cross_verified.append("local_draft_retained_after_cross_page_back")
            if len(cross_back_attempts) > 1:
                cross_limitations.append(
                    f"cross_page_history_back_needed_{len(cross_back_attempts)}_calls_to_leave_edit (iframe srcDoc history entry)"
                )
        else:
            cross_limitations.append(
                f"cross_page_history_back_did_not_reach_components_after_{len(cross_back_attempts)}_calls (final_path={cross_final_path})"
            )
            if draft_retained_cross:
                cross_verified.append("local_draft_retained_after_cross_page_back")
        if beforeunload_triggered:
            cross_verified.append("cross_page_back_triggered_beforeunload")
        else:
            cross_limitations.append("beforeunload_not_triggered_on_cross_page_back")

        browser_navigation = {
            "verified": same_doc_verified + cross_verified,
            "browser_limitations": same_doc_limitations + cross_limitations,
            "forward_recovery_status": forward_recovery_status,
            "skipped_forward_recovery": skipped_forward_recovery,
            "same_document_back": {
                "reached_works": reached_works,
                "attempts_used": len(back_attempts),
                "verified": same_doc_verified,
                "browser_limitations": same_doc_limitations,
                "forward_recovery_status": forward_recovery_status,
                "skipped_forward_recovery": skipped_forward_recovery,
            },
            "cross_page_back": {
                "reached_components": reached_components,
                "attempts_used": len(cross_back_attempts),
                "beforeunload_triggered": beforeunload_triggered,
                "verified": cross_verified,
                "browser_limitations": cross_limitations,
            },
        }
        steps.append(("10b. 跨页浏览器返回(/components<-编辑页)", {
            "url_path": cross_final_path,
            "reached_components": reached_components,
            "beforeunload_triggered": beforeunload_triggered,
            "native_dialogs": cross_dialogs,
            "attempts": cross_back_attempts,
            "verified": cross_verified,
            "browser_limitations": cross_limitations,
            "forward_recovery_status": "not_applicable",
            "skipped_forward_recovery": {
                "skipped": False,
                "reason": "not applicable to cross-page back probe",
            },
        }, cross_storage))
        # Return to /dashboard?lang=zh#works to continue account switch test.
        page.on("dialog", accept_any)
        try:
            site["open_page"](page, "/dashboard?lang=zh#works")
        finally:
            page.remove_listener("dialog", accept_any)
        expect(page.locator(".ws-me h1")).to_have_text("演示创作者")

        # Step 7: Also create an unsaved #new draft for Account A, then logout & switch to Account B.
        page.evaluate("location.hash = 'new'")
        expect(page.locator(".we-page h1")).to_have_text("发布作品")
        f["title"].fill("账号A隔离校验")
        f["description"].fill(SEG_LEAK)
        expect(f["local_cache"]).to_have_attribute("data-status", "cached")
        pre_logout_storage = session_draft_summary(page)
        assert pre_logout_storage["count"] == 2  # both work:<id> and new

        # Logout Account A via UI menu.
        site["logout"](page, ".ws-user")
        expect(page.get_by_role("button", name="登录", exact=True)).to_be_visible()
        post_logout_storage = session_draft_summary(page)
        assert post_logout_storage["count"] == 0, "account A drafts were not cleared on logout"

        # Switch to Account B (synthetic operator) in the same tab.
        login_operator_then_dashboard(page)
        expect(page.locator('dialog[open][aria-label="恢复编辑"]')).to_have_count(0)
        expect(f["title"]).to_have_value("")
        expect(f["description"]).to_have_value("")
        expect(f["code"]).to_have_value("")

        # Also test defensive cleanup: inject a foreign account draft key in sessionStorage and reload as Account B.
        page.evaluate("""text => {
            sessionStorage.setItem('swan:studio:foreign-synthetic-acct:new', JSON.stringify({
                form: { kind:'component', origin:'original', title:'FOREIGN', credit:'', author:'',
                        description:text, tags:'', category:'other', source:'', changes:'',
                        license:'reference', format:'html', ai:false, code:'<b>X</b>' },
                amount: ''
            }))
        }""", SEG_LEAK)
        page.reload(wait_until="domcontentloaded")
        expect(page.locator(".we-page h1")).to_have_text("发布作品")
        expect(page.locator('dialog[open][aria-label="恢复编辑"]')).to_have_count(0)
        expect(f["description"]).to_have_value("")
        post_switch_storage = session_draft_summary(page)
        assert post_switch_storage["count"] == 0, "foreign account draft was not purged on mount"
        steps.append(("11. 退出并切换至账号B(演示站长)", {
            "post_logout_draft_count": post_logout_storage["count"],
            "post_switch_draft_count": post_switch_storage["count"],
            "restore_dialog_shown": False,
            "leaked_text": False,
        }, post_switch_storage))

        # Logout Account B cleanly.
        site["logout"](page, ".ws-user")
        completed = True
        assert not errors, errors
        print(f"PASS Scenario 1: offline -> reconnect -> reload -> account switch (forward recovery: {forward_recovery_status})")
        return work_id
    finally:
        report["main_flow"] = {
            "completed": completed,
            "work_id_created": work_id is not None,
            "browser_navigation": browser_navigation,
            "steps": steps,
            "errors": errors,
        }
        page.context.close()


def scenario_stale_conflict(browser, origin, work_id, created_ids, report):
    """Scenario 2: Stale revision 409 conflict (live save + offline recovery mismatch)."""
    errors_a = []
    errors_b = []
    # 409 on /api/studio is expected in Scenario 2A.
    page_a = new_isolated_page(browser, origin, errors_a, expected_statuses=[("/api/studio", 409)])
    page_b = new_isolated_page(browser, origin, errors_b)
    conflict_log = {}
    completed = False
    try:
        # 2A: Live save 409 conflict.
        login_creator(page_a)
        goto_dashboard(page_a, f"edit={work_id}")
        f_a = editor_fields(page_a)
        expect(f_a["cloud_status"]).to_have_attribute("data-version", "2")
        f_a["autosave"].click()
        expect(f_a["autosave"]).to_have_attribute("aria-checked", "true")

        # Window 2 updates the same work to v3.
        login_creator(page_b)
        goto_dashboard(page_b, f"edit={work_id}")
        f_b = editor_fields(page_b)
        expect(f_b["cloud_status"]).to_have_attribute("data-version", "2")
        f_b["description"].fill(SEG_REMOTE_V3)
        saved_v3 = save_draft_expect_ok(page_b)
        assert saved_v3["version"] == 3

        # Window 1 makes conflicting edit based on stale v2 and clicks save -> 409.
        f_a["description"].fill(SEG_LOCAL_CONFLICT)
        with page_a.expect_response(lambda r: urlsplit(r.url).path == "/api/studio" and r.request.method == "POST") as resp:
            f_a["save_btn"].click()
        assert resp.value.status == 409
        dialog = page_a.locator('dialog[open][aria-label="草稿保存冲突"]')
        expect(dialog).to_be_visible()
        expect(dialog).to_contain_text("其他窗口可能已更新这份稿件。自动保存已暂停，本页修改仍在。")
        expect(f_a["autosave"]).to_have_attribute("aria-checked", "false")
        expect(f_a["autosave"]).to_be_disabled()

        # Verify clicking "重新加载" requires explicit second confirmation before discarding local edits.
        dialog.get_by_role("button", name="重新加载", exact=True).click()
        expect(dialog).to_contain_text("放弃尚未保存的修改？")
        expect(dialog.get_by_role("button", name="放弃本页修改并重新加载", exact=True)).to_be_visible()
        dialog.get_by_role("button", name="取消", exact=True).click()
        expect(dialog).to_contain_text("其他窗口可能已更新这份稿件")

        # Save conflicting local edits as a new copy so neither edit is lost.
        with page_a.expect_response(lambda r: urlsplit(r.url).path == "/api/studio" and r.request.method == "POST") as copy_resp:
            dialog.get_by_role("button", name="另存为新草稿", exact=True).click()
        assert copy_resp.value.status == 200
        copy_body = copy_resp.value.json()
        copy_id = copy_body["id"]
        assert copy_id != work_id
        created_ids.append(copy_id)
        expect(dialog).to_have_count(0)
        expect(page_a).to_have_url(re.compile(rf"#edit={re.escape(copy_id)}$"))
        expect(f_a["description"]).to_have_value(SEG_LOCAL_CONFLICT)

        # Confirm original work still intact with Window 2's v3 edits.
        goto_dashboard(page_a, f"edit={work_id}")
        expect(f_a["cloud_status"]).to_have_attribute("data-version", "3")
        expect(f_a["description"]).to_have_value(SEG_REMOTE_V3)
        conflict_log["live_409"] = {
            "http_status": 409,
            "autosave_paused_and_disabled": True,
            "reload_requires_second_confirm": True,
            "copy_preserved_local_edit": True,
            "original_preserved_remote_v3": True,
        }

        # 2B: Offline/reload recovery version mismatch (cached v3 vs cloud v4).
        page_a.context.set_offline(True)
        f_a["description"].fill(SEG_STALE_LOCAL)
        expect(f_a["local_cache"]).to_have_attribute("data-status", "cached")
        cached_v3 = session_draft_summary(page_a)
        assert cached_v3["keys"][0]["version"] == 3

        # Window 2 advances cloud work to v4 while Window 1 is offline.
        goto_dashboard(page_b, f"edit={work_id}")
        f_b["description"].fill(SEG_REMOTE_V4)
        saved_v4 = save_draft_expect_ok(page_b)
        assert saved_v4["version"] == 4

        # Window 1 reconnects and reloads -> sees restore prompt -> clicking restore immediately triggers conflict dialog!
        page_a.context.set_offline(False)
        page_a.once("dialog", lambda d: d.accept())
        page_a.reload(wait_until="domcontentloaded")
        restore_dialog = page_a.locator('dialog[open][aria-label="恢复编辑"]')
        expect(restore_dialog).to_be_visible()
        restore_dialog.get_by_role("button", name="恢复编辑", exact=True).click()
        expect(dialog).to_be_visible()
        expect(f_a["description"]).to_have_value(SEG_STALE_LOCAL)
        expect(f_a["cloud_status"]).to_have_attribute("data-version", "4")

        # Now confirm explicit reload latest discards stale local draft and loads v4 cleanly.
        dialog.get_by_role("button", name="重新加载", exact=True).click()
        with page_a.expect_response(lambda r: urlsplit(r.url).path == "/api/studio" and r.request.method == "GET") as rel:
            dialog.get_by_role("button", name="放弃本页修改并重新加载", exact=True).click()
        assert rel.value.status == 200
        expect(dialog).to_have_count(0)
        expect(f_a["description"]).to_have_value(SEG_REMOTE_V4)
        expect(f_a["cloud_status"]).to_have_attribute("data-version", "4")
        assert session_draft_summary(page_a)["count"] == 0
        conflict_log["stale_recovery_mismatch"] = {
            "cached_version": 3,
            "cloud_version": 4,
            "conflict_prompt_on_restore": True,
            "explicit_reload_loaded_v4_and_cleared_cache": True,
        }

        completed = True
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS Scenario 2: stale revision 409 conflict & offline recovery version mismatch")
    finally:
        report["stale_conflict"] = {**conflict_log, "completed": completed, "errors": errors_a + errors_b}
        page_a.context.close()
        page_b.context.close()


def scenario_storage_modes(browser, origin, work_id, created_ids, report, *, inject_c2_save_status=None):
    """Scenario 3: Compare same-tab vs another browser context vs storage-denied modes."""
    modes = {}
    report["storage_modes"] = modes

    # Mode B: Another browser / separate BrowserContext while Tab 1 holds unsaved local edit.
    err_tab1, err_ctx2 = [], []
    tab1 = new_isolated_page(browser, origin, err_tab1)
    ctx2 = new_isolated_page(browser, origin, err_ctx2)
    try:
        login_creator(tab1)
        goto_dashboard(tab1, f"edit={work_id}")
        f1 = editor_fields(tab1)
        expect(f1["cloud_status"]).to_have_attribute("data-version", "4")
        f1["description"].fill(SEG_TAB_ONLY)
        expect(f1["local_cache"]).to_have_attribute("data-status", "cached")
        tab1_storage = session_draft_summary(tab1)
        assert tab1_storage["count"] == 1 and "SYN-TAB-ONLY" in tab1_storage["keys"][0]["desc_markers"]

        # Fresh separate BrowserContext signs in as the same synthetic creator.
        login_creator(ctx2)
        goto_dashboard(ctx2, f"edit={work_id}")
        f2 = editor_fields(ctx2)
        expect(f2["cloud_status"]).to_have_attribute("data-version", "4")
        expect(ctx2.locator('dialog[open][aria-label="恢复编辑"]')).to_have_count(0)
        expect(f2["description"]).to_have_value(SEG_REMOTE_V4)
        ctx2_storage = session_draft_summary(ctx2)
        assert ctx2_storage["count"] == 0

        # Also check #new in separate BrowserContext has no restore dialog.
        goto_dashboard(ctx2, "new")
        expect(ctx2.locator('dialog[open][aria-label="恢复编辑"]')).to_have_count(0)
        expect(f2["description"]).to_have_value("")

        modes["separate_context"] = {
            "tab1_has_local_unsaved": True,
            "ctx2_restore_dialog": False,
            "ctx2_sees_cloud_only": True,
            "ctx2_session_draft_count": ctx2_storage["count"],
            "errors": err_tab1 + err_ctx2,
        }
        assert not err_tab1 and not err_ctx2, (err_tab1, err_ctx2)
        print("PASS Scenario 3B: separate BrowserContext only sees cloud version")
    finally:
        tab1.context.close()
        ctx2.context.close()

    # Mode C1: Storage methods throw SecurityError and QuotaExceededError.
    for err_name in ("SecurityError", "QuotaExceededError"):
        errs = []
        page = new_isolated_page(
            browser,
            origin,
            errs,
            init_script=STORAGE_DENY_METHOD_SCRIPT,
            init_arg=err_name,
        )
        try:
            login_creator(page)
            page.locator(".ws-publish").click()
            expect(page.locator(".we-page h1")).to_have_text("发布作品")
            f = editor_fields(page)
            f["title"].fill(f"{TITLE_BASE}-{err_name}")
            f["description"].fill(SEG_A + "\n" + SEG_B)
            f["code"].fill(CODE_A)
            method_probe = page.evaluate("""() => {
                let ls = 'ok', ss = 'ok'
                try { localStorage.setItem('__probe__', '1') } catch (e) { ls = e.name }
                try { sessionStorage.setItem('__probe__', '1') } catch (e) { ss = e.name }
                return { localStorage: ls, sessionStorage: ss }
            }""")
            assert method_probe == {"localStorage": err_name, "sessionStorage": err_name}, method_probe
            expect(f["local_cache"]).to_have_attribute("data-status", "cacheFailed")
            expect(f["local_cache"]).to_have_text("此浏览器无法保留临时副本，请及时保存草稿。")
            ui_state = read_ui_state(page)

            # Confirm manual cloud save still succeeds despite denied storage.
            saved = save_draft_expect_ok(page)
            created_ids.append(saved["id"])
            expect(f["cloud_status"]).to_have_attribute("data-version", "1")
            expect(f["cloud_status"]).to_contain_text("已保存到工作台")

            # Make another unsaved edit and reload: verify no crash and no recovery dialog.
            f["description"].fill(SEG_A + "\n" + SEG_B2)
            expect(f["local_cache"]).to_have_attribute("data-status", "cacheFailed")
            page.once("dialog", lambda d: d.accept())
            page.reload(wait_until="domcontentloaded")
            expect(page.locator('dialog[open][aria-label="恢复编辑"]')).to_have_count(0)
            expect(f["description"]).to_have_value(SEG_A + "\n" + SEG_B)

            modes[f"storage_method_{err_name}"] = {
                "crashed": bool(errs),
                "errors": errs,
                "degraded_notice": ui_state["local_status"],
                "cloud_save_ok": True,
                "reload_recovery_available": False,
            }
            assert not errs, errs
            print(f"PASS Scenario 3C1 ({err_name}): graceful cacheFailed notice & cloud save works")
        finally:
            page.context.close()

    # Mode C2: Property-getter SecurityError on window.localStorage & window.sessionStorage
    # (simulates strict browser privacy sandboxes where accessing the getter itself throws).
    errs_c2 = []
    page_c2 = new_isolated_page(browser, origin, errs_c2, init_script=STORAGE_DENY_ACCESSOR_SCRIPT)
    c2_stage = "init"
    storage_probe = None
    ui_c2 = None
    try:
        c2_stage = "login_creator"
        login_creator(page_c2)
        c2_stage = "open_new"
        page_c2.locator(".ws-publish").click()
        expect(page_c2.locator(".we-page h1")).to_have_text("发布作品")
        c2_stage = "fill_fields"
        f = editor_fields(page_c2)
        f["title"].fill(f"{TITLE_BASE}-AccessorBlocked")
        f["description"].fill(SEG_A)
        page_c2.wait_for_timeout(1200)
        ui_c2 = read_ui_state(page_c2)
        storage_probe = page_c2.evaluate("""() => {
            let ls = 'ok', ss = 'ok'
            try { void window.localStorage } catch (e) { ls = e.name }
            try { void window.sessionStorage } catch (e) { ss = e.name }
            return { localStorage: ls, sessionStorage: ss }
        }""")
        assert storage_probe == {"localStorage": "SecurityError", "sessionStorage": "SecurityError"}, storage_probe
        expect(f["local_cache"]).to_have_attribute("data-status", "cacheFailed")
        expect(f["local_cache"]).to_have_text("此浏览器无法保留临时副本，请及时保存草稿。")
        ui_c2 = read_ui_state(page_c2)
        if inject_c2_save_status is not None:
            def inject_save_failure(route):
                if route.request.method == "POST":
                    return route.fulfill(
                        status=inject_c2_save_status,
                        content_type="application/json",
                        headers={"x-swan-handler": "node"},
                        body=json.dumps({"error": "synthetic_c2_save_failure"}),
                    )
                return route.continue_()

            page_c2.route(origin + "/api/studio", inject_save_failure)
        c2_stage = "cloud_save"
        saved_c2 = save_draft_expect_ok(page_c2)
        created_ids.append(saved_c2["id"])
        expect(f["cloud_status"]).to_have_attribute("data-version", "1")
        modes["storage_accessor_SecurityError"] = {
            "stage": "completed",
            "crashed": bool(errs_c2),
            "errors": list(errs_c2),
            "storage_probe": storage_probe,
            "degraded_notice": ui_c2["local_status"],
            "local_attr": ui_c2["local_attr"],
            "footer_error": ui_c2["footer_error"],
            "cloud_status_before_save": ui_c2["cloud_status"],
            "cloud_save_ok": True,
            **({"injected_save_status": inject_c2_save_status} if inject_c2_save_status is not None else {}),
        }
        status_label = "FAIL" if errs_c2 else "PASS"
        print(f"{status_label} Scenario 3C2 (getter SecurityError): probe={storage_probe}, notice={ui_c2['local_status']!r}, errors={errs_c2}")
    except Exception as exc:
        try:
            body_len = page_c2.evaluate("document.body ? document.body.innerText.trim().length : 0")
        except Exception:
            body_len = 0
        try:
            ui_after = read_ui_state(page_c2)
        except Exception:
            ui_after = None
        c2_errors = list(errs_c2) + [type(exc).__name__]
        modes["storage_accessor_SecurityError"] = {
            "stage": c2_stage,
            "crashed": True,
            "errors": c2_errors,
            "body_text_len": body_len,
            "storage_probe": storage_probe,
            "degraded_notice": ui_c2["local_status"] if ui_c2 else "",
            "local_attr": ui_c2["local_attr"] if ui_c2 else None,
            "footer_error": ui_after["footer_error"] if ui_after else "",
            "cloud_save_ok": False,
            **({"injected_save_status": inject_c2_save_status} if inject_c2_save_status is not None else {}),
        }
        print(f"FAIL Scenario 3C2 (getter SecurityError) blocked at {c2_stage}: {type(exc).__name__}, errors={c2_errors}, body_len={body_len}")
    finally:
        page_c2.context.close()


def resolve_chromium_executable(playwright):
    """Use Playwright's default browser when installed, else fall back to a sibling cached revision."""
    default_path = Path(playwright.chromium.executable_path)
    if default_path.exists():
        return None
    cache_root = default_path.parents[2] if len(default_path.parents) >= 3 else None
    if cache_root and cache_root.is_dir():
        for pattern in ("chromium_headless_shell-*", "chromium-*"):
            for folder in sorted(cache_root.glob(pattern), reverse=True):
                for name in ("chrome-headless-shell.exe", "chrome.exe", "headless_shell", "chrome"):
                    for candidate in folder.rglob(name):
                        if candidate.is_file():
                            return str(candidate)
    return None


def evaluate_failures(report, primary_error=None):
    """Collect every failure across scenarios, storage modes, cleanup, and unexpected errors."""
    failures = []
    if primary_error is not None:
        failures.append(f"unexpected_error: {type(primary_error).__name__}")

    main_flow = report.get("main_flow")
    if not isinstance(main_flow, dict):
        failures.append("main_flow: missing result")
    else:
        if not main_flow.get("completed"):
            failures.append("main_flow: did not complete")
        if main_flow.get("errors"):
            failures.append(f"main_flow: unexpected errors {main_flow['errors']}")

    stale_conflict = report.get("stale_conflict")
    if not isinstance(stale_conflict, dict):
        failures.append("stale_conflict: missing result")
    else:
        if not stale_conflict.get("completed"):
            failures.append("stale_conflict: did not complete")
        if stale_conflict.get("errors"):
            failures.append(f"stale_conflict: unexpected errors {stale_conflict['errors']}")

    storage_modes = report.get("storage_modes")
    if not isinstance(storage_modes, dict):
        failures.append("storage_modes: missing result")
    else:
        sep = storage_modes.get("separate_context")
        if not isinstance(sep, dict):
            failures.append("storage_modes.separate_context: missing result")
        elif sep.get("errors"):
            failures.append(f"storage_modes.separate_context: unexpected errors {sep['errors']}")

        for mode_name in ("storage_method_SecurityError", "storage_method_QuotaExceededError"):
            mode = storage_modes.get(mode_name)
            if not isinstance(mode, dict):
                failures.append(f"storage_modes.{mode_name}: missing result")
                continue
            if mode.get("cloud_save_ok") is not True:
                failures.append(f"storage_modes.{mode_name}: cloud_save_ok={mode.get('cloud_save_ok')!r}")
            if mode.get("crashed"):
                failures.append(f"storage_modes.{mode_name}: crashed=True")
            if mode.get("errors"):
                failures.append(f"storage_modes.{mode_name}: unexpected errors {mode['errors']}")

        c2 = storage_modes.get("storage_accessor_SecurityError")
        if not isinstance(c2, dict):
            failures.append("storage_modes.storage_accessor_SecurityError: missing result")
        else:
            if c2.get("stage") != "completed":
                failures.append(
                    f"storage_modes.storage_accessor_SecurityError: incomplete stage={c2.get('stage')!r}"
                )
            if c2.get("cloud_save_ok") is not True:
                failures.append(
                    f"storage_modes.storage_accessor_SecurityError: cloud_save_ok={c2.get('cloud_save_ok')!r}"
                )
            if c2.get("crashed"):
                failures.append("storage_modes.storage_accessor_SecurityError: crashed=True")
            if c2.get("errors"):
                failures.append(
                    f"storage_modes.storage_accessor_SecurityError: unexpected errors {c2['errors']}"
                )

    cleanup = report.get("cleanup")
    if not isinstance(cleanup, dict):
        failures.append("cleanup: missing result")
    else:
        if cleanup.get("failed"):
            failures.append(f"cleanup: exception {cleanup['failed']}")
        if cleanup.get("removed_count") != cleanup.get("created_count"):
            failures.append(
                f"cleanup: removed {cleanup.get('removed_count')} != created {cleanup.get('created_count')}"
            )
        if cleanup.get("errors"):
            failures.append(f"cleanup: unexpected errors {cleanup['errors']}")

    return failures


def run(origin, *, inject_c2_save_status=None):
    created_ids = []
    report = {}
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
            primary_error = None
            try:
                work_id = scenario_main_flow(browser, origin, created_ids, report)
                scenario_stale_conflict(browser, origin, work_id, created_ids, report)
                scenario_storage_modes(
                    browser,
                    origin,
                    work_id,
                    created_ids,
                    report,
                    inject_c2_save_status=inject_c2_save_status,
                )
            except Exception as exc:
                primary_error = exc
                line = [
                    frame.lineno
                    for frame in traceback.extract_tb(exc.__traceback__)
                    if frame.filename == __file__
                ]
                report["unexpected_error"] = {
                    "type": type(exc).__name__,
                    "line": line[-1] if line else None,
                }
            finally:
                clean_errors = []
                cleaner = new_isolated_page(browser, origin, clean_errors)
                unique_created = len(dict.fromkeys(created_ids))
                try:
                    removed = delete_synthetic_drafts(cleaner, created_ids)
                    if cleaner.locator(".ws-user").count():
                        site["logout"](cleaner, ".ws-user")
                    report["cleanup"] = {
                        "created_count": unique_created,
                        "removed_count": removed,
                        "errors": clean_errors,
                    }
                    if removed == unique_created and not clean_errors:
                        print(f"PASS Cleanup: removed {removed}/{unique_created} synthetic drafts")
                    else:
                        print(
                            f"FAIL Cleanup: removed {removed}/{unique_created} synthetic drafts, errors={clean_errors}"
                        )
                except Exception as clean_exc:
                    report["cleanup"] = {
                        "created_count": unique_created,
                        "removed_count": -1,
                        "errors": clean_errors,
                        "failed": type(clean_exc).__name__,
                    }
                    print(f"FAIL Cleanup: exception {type(clean_exc).__name__}, errors={clean_errors}")
                finally:
                    cleaner.context.close()

    failures = evaluate_failures(report, primary_error)
    report["verdict"] = {
        "passed": not failures,
        "failures": failures,
    }
    sanitized = re.sub(r"sw-[0-9a-f]{20}", "<synthetic-work-id>", json.dumps(report, ensure_ascii=False, indent=2))
    print("REPORT_JSON_START")
    print(sanitized)
    print("REPORT_JSON_END")
    return failures


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Verify offline draft recovery, stale conflicts, browser navigation, and storage-denied fallback."
    )
    parser.add_argument(
        "--inject-c2-save-status",
        type=int,
        default=None,
        metavar="STATUS",
        help="Optional HTTP error status (400-599, e.g. 503) to inject on Scenario 3C2 POST /api/studio for failure-path verification.",
    )
    args = parser.parse_args(argv)
    if args.inject_c2_save_status is not None and not (400 <= args.inject_c2_save_status <= 599):
        parser.error("--inject-c2-save-status must be between 400 and 599")
    return args


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    args = parse_args()
    for key in ("DEBUG", "DEBUG_FILE", "PWDEBUG"):
        os.environ.pop(key, None)
    try:
        with site["fixture"]() as base:
            print("Started isolated site fixture")
            failures = run(base, inject_c2_save_status=args.inject_c2_save_status)
    except Exception as error:
        # Playwright assertion details may contain source, rendered markup or session data.
        line = [frame.lineno for frame in traceback.extract_tb(error.__traceback__) if frame.filename == __file__]
        where = f" at line {line[-1]}" if line else ""
        raise SystemExit(f"FAIL offline draft verification{where} ({type(error).__name__})") from None
    if failures:
        print(f"FAIL offline draft verification ({len(failures)} failure(s)):")
        for item in failures:
            print(f"  - {item}")
        raise SystemExit(1)
    print("PASS offline draft verification and fixture shutdown")
