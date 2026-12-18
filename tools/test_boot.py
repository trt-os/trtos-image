#!/usr/bin/env python3
"""End-to-end boot test in headless Chromium (pip: playwright). Run tools/build.py first."""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "http://localhost:8765/"
# The canvas fills the window and shows the desktop. Layout below assumes a 1280x720 viewport, DPR 1, where the WM's
# UI unit u is 2 px: panel at the bottom, launch button at (4, 696)-(90, 716), first window's outer box (398, 184)-(882, 508)
# with its title bar at y 186..205 and close box (862, 188)-(878, 204); a second window is cascaded by (24, 24).
FULL = """(() => { const c = document.querySelector('#trtos_fb0'); if (!c) return false;
  const r = c.getBoundingClientRect();
  return r.width === innerWidth && r.height === innerHeight && c.width === Math.round(innerWidth * devicePixelRatio); })()"""
# counts canvas repaints: the display driver must paint once per frame, never row by row
COUNT = """window.trtos_test_paints = 0; const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (...a) { window.trtos_test_paints++; return put.apply(this, a); };"""
PIXEL = """([x, y, want]) => { const c = document.querySelector('#trtos_fb0'); if (!c) return false;
  const d = c.getContext('2d').getImageData(x, y, 1, 1).data; return want.every((v, i) => d[i] === v); }"""
DESK, PANEL, BTN, BTN_HOT = (32, 74, 98), (48, 48, 58), (70, 110, 190), (100, 140, 220)
TITLE, TITLE_OFF, CLIENT, BOX = (60, 100, 180), (100, 100, 112), (0, 0, 0), (20, 40, 90)

def at(page, x, y, want):
    """Wait until the framebuffer pixel (x, y) has colour want. Keep the mouse pointer away from it: the cursor is drawn there."""
    page.wait_for_function(PIXEL, arg=[x, y, list(want)])

def wm_scenario(page):
    page.wait_for_function(FULL)
    at(page, 640, 100, DESK)
    at(page, 640, 715, PANEL)
    at(page, 7, 706, BTN)
    page.mouse.move(40, 700)
    at(page, 7, 706, BTN_HOT)                                        # hover
    page.mouse.click(47, 706)                                        # launch: a client process draws into its window
    at(page, 700, 195, TITLE)
    at(page, 507, 356, BOX)
    page.mouse.move(700, 195)                                        # drag the window by its title bar
    page.wait_for_timeout(300)
    before = page.evaluate("window.trtos_test_paints")
    page.mouse.down()
    page.mouse.move(600, 245, steps=4)
    page.mouse.move(500, 295, steps=4)
    page.mouse.up()
    page.mouse.move(40, 400)
    at(page, 500, 295, TITLE)
    painted = page.evaluate("window.trtos_test_paints") - before
    assert painted < 40, f"{painted} canvas repaints for one drag: rows are being painted one by one"
    at(page, 500, 295, TITLE)
    at(page, 700, 195, DESK)
    page.mouse.click(670, 296)                                       # close box of the moved window
    page.mouse.move(40, 400)
    at(page, 500, 295, DESK)
    page.mouse.click(47, 706)                                        # two windows: the later one has focus
    at(page, 700, 195, TITLE)
    page.mouse.click(47, 706)
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE_OFF)
    at(page, 700, 219, TITLE)
    page.mouse.click(700, 195)                                       # clicking the first raises it
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE)
    at(page, 700, 219, CLIENT)
    page.mouse.click(870, 196)                                       # close both
    page.mouse.click(894, 220)
    page.mouse.move(40, 400)
    at(page, 700, 195, DESK)
    at(page, 700, 219, DESK)

server = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), "8765"], stdout=subprocess.DEVNULL)
try:
    time.sleep(1)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_context(viewport={"width": 1280, "height": 720}).new_page()
        log = []
        page.on("console", lambda m: log.append(m.text))
        page.on("pageerror", lambda e: log.append("pageerror " + str(e)))
        page.on("dialog", lambda d: d.accept())
        page.add_init_script(COUNT)
        page.goto(URL)
        page.set_input_files("input[type=file]", str(ROOT / "dist/trtos_boot.tar"))
        page.get_by_text("Boot failed").wait_for()                       # no rootfs yet
        page.get_by_label("Install rootfs").set_input_files(str(ROOT / "dist/trtos_rootfs.tar"))
        page.get_by_text("Rootfs installed").wait_for()
        page.get_by_text("Retry boot").click()
        page.wait_for_selector("#trtos_fb0")
        wm_scenario(page)
        page.screenshot(path=str(ROOT / "build/screen.png"))
        page.reload()                                                    # cold boot
        page.wait_for_function(FULL)
        at(page, 640, 100, DESK)
        second = browser.contexts[0].new_page()                          # image is locked by the first tab
        second.goto(URL)
        second.get_by_text("Boot failed: rootfs").wait_for()
        second.close()
        page.goto(URL + "?trtos_menu")
        page.get_by_label("Install rootfs").set_input_files(str(ROOT / "dist/trtos_test_rootfs.tar"))
        page.get_by_text("Rootfs installed").wait_for()
        for run in ("first", "second"):                                  # second boot also compacts
            with page.expect_console_message(lambda m: "trtos_test: " in m.text or "FAIL" in m.text or "crashed" in m.text) as got:
                if run == "first":
                    page.get_by_text("Retry boot").click()
                else:
                    page.goto(URL)
            assert got.value.text.endswith("PASS " + run), got.value.text
        page.goto(URL + "?trtos_menu")
        page.get_by_label("Install rootfs").set_input_files(str(ROOT / "dist/trtos_rootfs.tar"))
        page.get_by_text("Rootfs installed").wait_for()
        page.goto(URL + "?trtos_menu")
        page.locator("input:not([type])").fill("/nope.js")
        page.get_by_text("Boot from this path").click()
        page.get_by_text("no such file: /nope.js").wait_for()
        page.goto(URL + "?trtos_reset")
        page.get_by_text("No boot stub installed").wait_for()
        bad = ROOT / "build/bad"
        bad.mkdir(exist_ok=True)
        (bad / "trtos_boot_stub").write_text("throw Error('deliberate')")
        subprocess.run(["tar", "--format=ustar", "-C", str(bad), "-cf", str(ROOT / "build/bad.tar"), "trtos_boot_stub"], check=True)
        page.set_input_files("input[type=file]", str(ROOT / "build/bad.tar"))
        page.get_by_text("Boot stub failed and was removed").wait_for()
        page.set_input_files("input[type=file]", str(ROOT / "dist/trtos_boot.tar"))
        page.wait_for_selector("#trtos_fb0")                             # rootfs survived
        print("PASS")
        browser.close()
finally:
    server.terminate()
    if "log" in dir():
        print("\n".join(log))
