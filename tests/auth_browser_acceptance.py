import os, socket, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ)
    for key in ("DATABASE_URL", "RENDER_SERVICE_ID"):
        env.pop(key, None)
    env["INVENTRACK_DB"] = str(Path(tmp)/"auth.sqlite3")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}"
    server=subprocess.Popen([sys.executable,"-m","uvicorn","backend.app:app","--host","127.0.0.1","--port",str(port)],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            if server.poll() is not None: raise RuntimeError("Server exited")
            try:
                urllib.request.urlopen(base+"/api/health",timeout=1).close()
                break
            except OSError: time.sleep(.2)
        else: raise RuntimeError("Server unavailable")
        with sync_playwright() as p:
            browser=p.chromium.launch(channel="msedge",headless=True)
            for width,height in [(1440,900),(360,800)]:
                page=browser.new_page(viewport={"width":width,"height":height})
                page.goto(base,wait_until="domcontentloaded")
                expect(page.locator("#auth-heading")).to_have_text("Welcome back.")
                expect(page.locator("#input-identifier")).to_be_visible()
                expect(page.locator("#signup-fields")).not_to_be_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                if width<900: expect(page.locator(".auth-brand")).not_to_be_visible()
                else: expect(page.locator(".auth-brand")).to_be_visible()
                page.locator("#auth-password-toggle").click()
                expect(page.locator("#input-password")).to_have_attribute("type","text")
                page.locator("#auth-password-toggle").click()
                expect(page.locator("#input-password")).to_have_attribute("type","password")
                page.locator("#tab-signup").click()
                expect(page.locator("#input-biz-name")).to_be_enabled()
                expect(page.locator("#input-identifier")).to_be_disabled()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                page.locator("#tab-login").click()
                expect(page.locator("#input-identifier")).to_be_enabled()
                expect(page.locator("#input-biz-name")).to_be_disabled()
                page.locator("button[onclick='quickDemoLogin()']").click()
                expect(page.locator("#dashboard-screen")).to_be_visible(timeout=15000)
                expect(page.locator("#auth-screen")).not_to_be_visible()
                print(f"PASS: {width}px layout, mode switch, password visibility, demo navigation",flush=True)
                page.close()
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
