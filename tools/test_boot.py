#!/usr/bin/env python3
"""End-to-end boot test in headless Chromium (pip: playwright). Run tools/build.py first."""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "http://localhost:8765/"
# The canvas fills the window and shows the desktop. Layout below assumes a 1280x720 viewport, DPR 1, where the WM's
# UI unit u is 2 px: the panel (trtos_panel) is the strip y 692..720 with its MENU button at (4, 695)-(66, 717); the menu
# popup (trtos_menu) opens above it, (0, 480)-(154, 692), eight entries 26 px apart; first window's outer box (398, 184)-(882, 508)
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
TITLE, TITLE_OFF = (60, 100, 180), (100, 100, 112)
TKBG, BTN_DOWN, RING, TAB_ON = (24, 28, 40), (40, 70, 140), (240, 200, 60), (34, 56, 112)   # trtos_trtui: window background, pressed button, focus ring
REGION = """([x, y, w, h]) => { const c = document.querySelector('#trtos_fb0'); if (!c) return null;
  return Array.from(c.getContext('2d').getImageData(x, y, w, h).data); }"""
CLIENT_BOX = (400, 201, 480, 300)    # first window's client area at 1280x720
MENU_BTN = (40, 706)
TAB0, TAB1 = (72, 697), (222, 697)   # a point in the panel's first and second window tab (146 px wide, from x 70, 4 px apart)
POPUP_BG = (153, 590)                # inside the menu popup, right of the entries: toolkit background while it is open, desktop after
def entry(k):                        # k-th menu entry (sorted: calc_gui, trt-browse, trt-edit, trtos_hello, trtos_menu, trtos_panel, trtos_wm, trtui-demo): a point on its text row
    return 60, 494 + 26 * k

def at(page, x, y, want):
    """Wait until the framebuffer pixel (x, y) has colour want. Keep the mouse pointer away from it: the cursor is drawn there."""
    try:
        page.wait_for_function(PIXEL, arg=[x, y, list(want)])
    except Exception:
        got = page.evaluate(REGION, [x, y, 1, 1])
        page.screenshot(path=str(ROOT / "build/fail.png"))
        raise AssertionError(f"pixel ({x}, {y}) is {got[:3]}, wanted {list(want)}") from None

def find(page, color, box=CLIENT_BOX):
    """First pixel of a colour inside box (x, y, w, h) -> (x, y), or None."""
    x0, y0, w, h = box
    d = page.evaluate(REGION, list(box))
    for i in range(0, len(d), 4):
        if (d[i], d[i + 1], d[i + 2]) == color:
            return x0 + (i // 4) % w, y0 + (i // 4) // w

def wait_find(page, color, box=CLIENT_BOX):
    for _ in range(100):
        found = find(page, color, box)
        if found:
            return found
        page.wait_for_timeout(100)
    raise AssertionError(f"no pixel of colour {color} in {box}")

def open_menu(page):
    page.mouse.click(*MENU_BTN)
    at(page, *POPUP_BG, TKBG)

def closed(page):
    at(page, *POPUP_BG, DESK)

def launch_hello(page):
    open_menu(page)
    page.mouse.click(*entry(3))

def launch_calc(page):
    open_menu(page)
    page.mouse.click(*entry(0))

def menu_scenario(page):
    """The panel's MENU button opens trtos_menu as a popup listing /bin; Escape, a click elsewhere and the button itself close it."""
    open_menu(page)
    for k in range(8):
        at(page, 100, 485 + 26 * k, BTN)                             # eight entries, nothing else
    at(page, 100, 690, TKBG)                                         # the popup is only as tall as its entries
    at(page, 2, 494, RING)                                           # the popup has keyboard focus
    page.mouse.move(100, 496)
    at(page, 100, 485, BTN_HOT)                                      # popup gets hover events
    page.mouse.move(40, 400)
    page.keyboard.press("Escape")
    closed(page)
    open_menu(page)
    page.mouse.click(700, 300)                                       # a click outside closes it ...
    closed(page)
    page.wait_for_timeout(300)
    at(page, 700, 195, DESK)                                         # ... and does nothing else
    open_menu(page)
    page.mouse.click(*MENU_BTN)                                      # the button toggles
    closed(page)
    page.wait_for_timeout(300)
    closed(page)                                                     # and it did not open again
    page.mouse.move(40, 400)

DISPLAY = (406, 213, 468, 21)        # calc_gui's display in the first window (client area at (400, 201))
def shown(page):
    """The display's pixels once they have stopped changing."""
    page.wait_for_timeout(500)
    return page.evaluate(REGION, list(DISPLAY))

def calc_scenario(page):
    """calc_gui: typing and clicking give the same display as the number typed in directly; errors and clear."""
    launch_calc(page)
    at(page, 700, 195, TITLE)
    at(page, *TAB0, TAB_ON)
    page.keyboard.type("c0")
    zero = shown(page)
    def same(keys, direct):
        page.keyboard.type(keys)
        got = shown(page)
        page.keyboard.type("c" + direct)
        assert got == shown(page), f"{keys!r} does not show what {direct!r} shows"
        return got
    six = same("7*6=", "42")
    assert six != zero
    same("c0.1+0.2=", "0.3")                                         # float noise is rounded away
    same("c5-8=", "-3")                                              # negative results
    same("c2+3*4=", "20")                                            # left to right, like a pocket calculator
    same("c5*-3=", "-15")                                            # a minus where a number starts
    same("c12<<7", "7")                                              # backspace
    same("c9=8", "8")                                                # a digit after = starts afresh
    page.keyboard.type("c1/0=")
    err = shown(page)
    assert err != zero
    page.keyboard.type("5")                                          # stuck until cleared
    assert shown(page) == err
    page.keyboard.type("c")
    assert shown(page) == zero
    page.mouse.click(518, 312)                                       # the 7 and 8 buttons
    page.mouse.click(600, 312)
    page.mouse.move(40, 400)
    got = shown(page)
    page.keyboard.type("c78")
    assert got == shown(page), "the 7 and 8 buttons do not type 78"
    page.keyboard.press("Enter")                                     # Enter is =, not a press of the focused button
    page.keyboard.type("+1=")
    page.keyboard.press("Enter")
    page.mouse.click(870, 196)                                       # close
    page.mouse.move(40, 400)
    at(page, 700, 195, DESK)
    at(page, *TAB0, PANEL)

def hello_scenario(page):
    """The first window runs trtos_hello (trtos_trtui, dynamically linked): hover, press, click, leave, keyboard, focus."""
    at(page, 410, 216, TKBG)
    bx, by = wait_find(page, BTN)                                    # the toolkit's button, wherever the layout put it
    wait_find(page, RING)                                            # it has the focus ring: the window has focus
    above = (400, 206, 480, by - 206 - 4)                            # the two labels
    page.mouse.move(bx + 4, by + 4)
    at(page, bx + 1, by + 1, BTN_HOT)                                # motion events: hover
    page.mouse.down()
    at(page, bx + 1, by + 1, BTN_DOWN)
    before = page.evaluate(REGION, list(above))
    page.mouse.up()                                                  # click: the counter label changes
    at(page, bx + 1, by + 1, BTN_HOT)
    for _ in range(100):
        if page.evaluate(REGION, list(above)) != before:
            break
        page.wait_for_timeout(100)
    else:
        raise AssertionError("click did not change the label")
    page.mouse.move(40, 400)
    at(page, bx + 1, by + 1, BTN)                                    # leave event: no longer hot
    before = page.evaluate(REGION, list(above))
    page.keyboard.press("Enter")                                     # keyboard: the focused button is activated
    for _ in range(100):
        if page.evaluate(REGION, list(above)) != before:
            break
        page.wait_for_timeout(100)
    else:
        raise AssertionError("Enter did not activate the button")

def resize_scenario(page):
    """Drag the grip at the bottom right of the first window: it shrinks, the client redraws at the new size, then regrow."""
    x0, y0, w, h = CLIENT_BOX
    gx, gy = x0 + w - 4, y0 + h + 6                                  # middle of the grip
    page.mouse.move(gx, gy)
    page.mouse.down()
    page.mouse.move(gx - 120, gy - 80, steps=6)
    page.mouse.up()
    page.mouse.move(40, 400)
    at(page, x0 + w - 20, y0 + h - 20, DESK)                         # outside the smaller window now
    at(page, x0 + 20, y0 + 20, TKBG)                                 # the client drew at the new size, not just the placeholder
    wait_find(page, BTN, (x0, y0, w - 120, h - 80))                  # and its button is inside the smaller area
    page.mouse.move(gx - 120, gy - 80)
    page.mouse.down()
    page.mouse.move(gx, gy, steps=6)
    page.mouse.up()
    page.mouse.move(40, 400)
    at(page, x0 + w - 20, y0 + h - 20, TKBG)                         # back to full size, drawn by the client

def wm_scenario(page):
    page.wait_for_function(FULL)
    at(page, 640, 100, DESK)
    at(page, 640, 715, PANEL)
    at(page, 7, 706, BTN)
    page.mouse.move(40, 700)
    at(page, 7, 706, BTN_HOT)                                        # hover
    menu_scenario(page)
    launch_hello(page)                                               # menu entry: a client process draws into its window
    closed(page)                                                     # the menu closes itself
    at(page, 700, 195, TITLE)
    at(page, *TAB0, TAB_ON)                                          # the window has a tab in the panel, dark: it has focus
    at(page, *TAB1, PANEL)
    hello_scenario(page)
    resize_scenario(page)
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
    launch_hello(page)                                               # two windows: the later one has focus
    at(page, 700, 195, TITLE)
    launch_hello(page)
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE_OFF)
    at(page, 700, 219, TITLE)
    at(page, *TAB0, BTN)                                             # two tabs; the focused window's is dark
    at(page, *TAB1, TAB_ON)
    page.mouse.click(*TAB0)                                          # clicking a tab raises and focuses its window
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE)
    at(page, 700, 219, TKBG)
    at(page, *TAB0, TAB_ON)
    at(page, *TAB1, BTN)
    page.mouse.click(*TAB1)
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE_OFF)
    at(page, 700, 219, TITLE)
    at(page, *TAB1, TAB_ON)
    page.mouse.click(700, 195)                                       # clicking the first raises it
    page.mouse.move(40, 400)
    at(page, 700, 195, TITLE)
    at(page, 700, 219, TKBG)
    page.mouse.click(870, 196)                                       # close both
    page.mouse.click(894, 220)
    page.mouse.move(40, 400)
    at(page, 700, 195, DESK)
    at(page, 700, 219, DESK)
    at(page, *TAB0, PANEL)                                           # no windows, no tabs
    at(page, *TAB1, PANEL)
    calc_scenario(page)

server = subprocess.Popen([sys.executable, str(ROOT / "repos/trtos-pages/tools/serve.py"), "8765"], stdout=subprocess.DEVNULL)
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
