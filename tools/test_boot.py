#!/usr/bin/env python3
"""End-to-end boot test in headless Chromium (pip: playwright). Run tools/build.py first."""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "http://localhost:8765/"
# canvas fills the window and the box (blue just left of the text) is centred on it
BOX = """(() => { const c = document.querySelector('#trtos_fb0'); if (!c) return false;
  const r = c.getBoundingClientRect(), s = Math.max(1, Math.min(c.width / 54 | 0, c.height / 40 | 0));
  return r.width === innerWidth && r.height === innerHeight && c.width === Math.round(innerWidth * devicePixelRatio)
    && c.getContext('2d').getImageData((c.width >> 1) - 19 * s, c.height >> 1, 1, 1).data[2] === 90; })()"""
server = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), "8765"], stdout=subprocess.DEVNULL)
try:
    time.sleep(1)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_context().new_page()
        log = []
        page.on("console", lambda m: log.append(m.text))
        page.on("pageerror", lambda e: log.append("pageerror " + str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(URL)
        page.set_input_files("input[type=file]", str(ROOT / "dist/trtos_boot.tar"))
        page.get_by_text("Boot failed").wait_for()                       # no rootfs yet
        page.get_by_label("Install rootfs").set_input_files(str(ROOT / "dist/trtos_rootfs.tar"))
        page.get_by_text("Rootfs installed").wait_for()
        page.get_by_text("Retry boot").click()
        page.wait_for_selector("#trtos_fb0")
        page.wait_for_function(BOX)
        page.screenshot(path=str(ROOT / "build/screen.png"))
        page.reload()                                                    # cold boot
        page.wait_for_function(BOX)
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
