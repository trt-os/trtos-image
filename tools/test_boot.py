#!/usr/bin/env python3
"""End-to-end boot test in headless Chromium (pip: playwright). Run tools/build.py first."""
import pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "http://localhost:8765/"
server = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), "8765"], stdout=subprocess.DEVNULL)
try:
    time.sleep(1)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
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
        page.wait_for_function("document.querySelector('#trtos_fb0').getContext('2d').getImageData(100,170,1,1).data[2] === 90")
        page.screenshot(path=str(ROOT / "build/screen.png"))
        page.reload()                                                    # cold boot
        page.wait_for_function("document.querySelector('#trtos_fb0')?.getContext('2d').getImageData(100,170,1,1).data[2] === 90")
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
