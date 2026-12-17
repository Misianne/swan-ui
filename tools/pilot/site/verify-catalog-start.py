"""Reproduce first-interaction and catalog transport failures on an isolated local site."""
import runpy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

site = runpy.run_path(str(Path(__file__).with_name("verify-browser.py")))


def cold_controls(page):
    # Keep the first idle turn pending while using the real controls. Do not
    # use an arbitrary CPU slowdown or a fixed number of ms for this check.
    page.add_init_script("""if (window === top) {
        let id=0, paused=true
        const work=new Map()
        const idle=window.requestIdleCallback.bind(window)
        const cancel=window.cancelIdleCallback.bind(window)
        window.requestIdleCallback=(fn,opts)=>{
            if(!paused) return idle(fn,opts)
            work.set(--id,fn)
            return id
        }
        window.cancelIdleCallback=k=>k<0?work.delete(k):cancel(k)
        window.waiting=()=>work.size>0
        window.resume=()=>{
            paused=false
            for(const [k,fn] of work) {
                work.delete(k)
                fn({didTimeout:false,timeRemaining:()=>25})
            }
        }
    }""")
    site["open_page"](page, "/components")
    expect(page.locator("article[data-id=switch]")).to_be_attached()
    page.wait_for_function("waiting()")
    choices = page.locator('.sw-toolbar [role="radio"]')
    first, last = choices.nth(0), choices.nth(1)
    expect(first).to_be_checked()
    a, b = first.bounding_box(), last.bounding_box()
    assert a and b
    page.mouse.move(a["x"] + a["width"]/2, a["y"] + a["height"]/2)
    page.mouse.down()
    page.mouse.move(b["x"] + b["width"]/2, b["y"] + b["height"]/2, steps=5)
    page.mouse.up()
    expect(last).to_be_checked()
    first.click()
    expect(first).to_be_checked()

    mobile = page.viewport_size["width"] < 900
    opener = page.locator('.sw-mobile-filters .swan-choice' if mobile else 'header [aria-haspopup=menu]').first
    panel = page.locator('.swan-options-list' if mobile else '[role=menu]').first
    opener.hover()
    page.mouse.down()
    page.mouse.move(3, 3)
    page.mouse.up()
    expect(panel).not_to_be_visible()
    opener.click()
    expect(panel).to_be_visible()
    expect(opener).to_have_attribute("aria-expanded", "true")
    item = panel.locator('[role=option], [role=menuitem]').last
    expect(item).to_be_visible()
    # The last item must not fade away when the drawing is ready. A visible
    # box alone would also match an option temporarily set to opacity zero.
    item.evaluate("""node=>{
        const host = node.closest('[data-glass-popup]')
        if (!host.hasAttribute('data-glass-off')) throw Error('Expected pending CSS menu')
        const list = node.closest('[role=listbox],[data-glass-list]')
        window.minimum=1
        window.finish=()=>{}
        const inspect=()=>{
            window.minimum=Math.min(window.minimum,+getComputedStyle(node).opacity,+getComputedStyle(list).opacity)
            const id=requestAnimationFrame(inspect)
            window.finish=()=>cancelAnimationFrame(id)
        }
        inspect()
        resume()
    }""")
    page.wait_for_timeout(1600)
    assert page.evaluate("finish(); minimum") > 0.9
    expect(panel).to_be_visible()
    page.keyboard.press("Escape")
    expect(opener).to_be_focused()
    field = page.locator('[role=search] input').first
    field.press_sequentially("tabs")
    expect(field).to_have_value("tabs")
    expect(page.locator("article[data-id=tabs]")).to_be_attached()
    field.fill("")
    page.keyboard.press("Escape")
    expect(page.locator("article[data-id=switch]")).to_be_attached()
    site["layout"](page, "dark" if mobile else "light")
    print("PASS cold drag, release outside, open menu, focus and search", page.viewport_size["width"])


def retry_gallery(page):
    page.add_init_script("""if (window === top) {
        const fetch = window.fetch.bind(window)
        window.stalls=[]
        window.fetch=(url,opt)=>{
            if (!String(url).startsWith('/api/gallery?') || !String(url).endsWith('page=1')) return fetch(url,opt)
            const stamp={at:performance.now(),cut:null}
            const attempt=stalls.push(stamp)
            if (attempt>2) return fetch(url,opt)
            const blocked=new Promise((_,reject)=>opt.signal.addEventListener('abort',()=>{
                stamp.cut=performance.now()
                reject(new DOMException('Simulated stop','AbortError'))
            }))
            return attempt===1 ? blocked : Promise.resolve({ok:true,json:()=>blocked})
        }
    }""")
    site["open_page"](page, "/components?group=glass")
    retry = page.locator('.sw-search-status[role=alert] button').first
    for i, kind in enumerate(["headers", "body"]):
        if i:
            retry.click()
        page.wait_for_function("i=>stalls[i]?.cut>0", arg=i, timeout=27000)
        expect(retry).to_be_visible()
        duration = page.evaluate("i=>stalls[i].cut-stalls[i].at", i)
        assert 19900 <= duration < 26000, duration
        print("PASS timeout while awaiting", kind, round(duration), "ms")
    with page.expect_response("**/api/gallery?*page=1") as response:
        retry.click()
    assert response.value.status == 200
    expect(retry).to_have_count(0)
    expect(page.locator("article[data-id=switch]")).to_be_attached()
    assert page.evaluate("stalls.length") == 3
    print("PASS retry restores the list in place")


def run():
    with site["fixture"]() as origin, sync_playwright() as pw:
        with pw.chromium.launch(
            args=["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
            proxy={"server": "http://127.0.0.1:9", "bypass": "127.0.0.1"},
        ) as browser:
            errors = []
            for width in (390, 1440):
                page = site["new_page"](browser, origin, errors, dark=width == 390)
                page.set_viewport_size({"width": width, "height": 875})
                page.emulate_media(reduced_motion="no-preference")
                cold_controls(page)
                page.context.close()
            page = site["new_page"](browser, origin, errors)
            retry_gallery(page)
            page.context.close()
            assert not errors, errors


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so browser assertions are enabled.")
    run()
