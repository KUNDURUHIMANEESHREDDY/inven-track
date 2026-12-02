"""Isolated real-browser test with synthetic speech-recognition results (no microphone)."""
import os, socket, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ)
    for key in ("DATABASE_URL", "RENDER_SERVICE_ID"):
        env.pop(key, None)
    env["INVENTRACK_DB"] = str(Path(tmp) / "voice.sqlite3")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    server = subprocess.Popen([sys.executable, "-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", str(port)], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(base+"/", timeout=1).close()
                break
            except OSError:
                time.sleep(.2)
        else:
            raise RuntimeError("Local server unavailable")
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page()
            page.add_init_script("""window.SpeechRecognition = class {
                start() { queueMicrotask(() => {
                    const result = [{transcript:'Add twenty Voice Test Rice at sixty rupees each and add ten Voice Test Juice at 35 rupees each'}];
                    result.isFinal = true; this.onresult?.({results:[result]});
                }); } abort() {} stop() {}
            };""")
            page.goto(base, wait_until="domcontentloaded", timeout=30000)
            page.locator("button[onclick='quickDemoLogin()']").click()
            expect(page.locator("#nav-inventory")).to_be_visible(timeout=15000)
            page.locator("#nav-inventory").click()
            page.locator("#voice-inventory-open").click()
            page.locator("#voice-inventory-mic").click()
            expect(page.locator("#voice-inventory-rows fieldset")).to_have_count(2)
            before = page.request.get(base+"/api/products").json()
            assert not any(row["name"].startswith("Voice Test") for row in before)
            page.locator("#voice-inventory-rows fieldset").nth(1).locator("[data-field=category]").select_option("Beverages")
            page.locator("#voice-inventory-save").click()
            expect(page.locator("#voice-inventory-dialog")).not_to_be_visible()
            expect(page.locator("#inventory-tbody")).to_contain_text("Voice Test Rice")
            expect(page.locator("#inventory-tbody")).to_contain_text("Voice Test Juice")
            saved = {row["name"]:row for row in page.request.get(base+"/api/products").json()}
            assert saved["Voice Test Rice"]["stock"] == 20
            assert saved["Voice Test Juice"]["price"] == 35
            assert saved["Voice Test Juice"]["category"] == "Beverages"
            page.reload(wait_until="domcontentloaded")
            expect(page.locator("#nav-inventory")).to_be_visible(timeout=15000)
            page.locator("#nav-inventory").click()
            expect(page.locator("#inventory-tbody")).to_contain_text("Voice Test Rice")
            browser.close()
            print("PASS: synthetic speech -> editable preview -> explicit confirmation -> real SQLite -> refreshed website -> reload")
    finally:
        server.terminate()
        server.wait(timeout=10)
