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
    # Opt-in only: allow the isolated Neon validation branch, never production.
    if os.getenv("VOICE_NEON_TEST_URL"):
        from urllib.parse import urlparse
        from cryptography.fernet import Fernet
        url = os.environ["VOICE_NEON_TEST_URL"]
        assert urlparse(url).hostname == "ep-long-pond-bitaowgg.c-5.ap-southeast-1.aws.neon.tech"
        try:
            socket.getaddrinfo(urlparse(url).hostname, 5432, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise RuntimeError(
                "Neon DNS preflight failed on this machine. Use an authorized network "
                "with access to the configured PostgreSQL endpoint."
            ) from exc
        env["DATABASE_URL"] = url
        env["INVENTRACK_AI_KEY"] = Fernet.generate_key().decode()

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    log_path = Path(tmp) / "startup.log"
    with log_path.open("wb") as log:
        server = subprocess.Popen([sys.executable, "-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", str(port)], cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    def startup_error(message):
        log = log_path.read_text(encoding="utf-8", errors="replace")
        if env.get("DATABASE_URL"):
            from urllib.parse import urlparse, unquote
            secret = env["DATABASE_URL"]
            log = log.replace(secret, "[redacted]")
            password = urlparse(secret).password
            if password:
                log = log.replace(password, "[redacted]").replace(unquote(password), "[redacted]")
        return RuntimeError(message + "\\n" + log[-5000:])
    try:
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            if server.poll() is not None:
                raise startup_error("FastAPI startup exited with code " + str(server.returncode))
            try:
                urllib.request.urlopen(base+"/api/health", timeout=1).close()
                break
            except OSError:
                time.sleep(.2)
        else:
            raise startup_error("FastAPI readiness deadline exceeded")
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page()
            page.add_init_script("""window.SpeechRecognition = class {
                start() { queueMicrotask(() => {
                    const result = [{transcript:'Add twenty Voice Test Rice at sixty rupees each and add ten Voice Test Juice at 35 rupees each'}];
                    result.isFinal = true; this.onresult?.({results:[result]});
                }); } abort() {} stop() {}
            };""")
            if env.get("DATABASE_URL"):
                assert page.request.get(base+"/api/health").json()["database"] == "postgresql"
                print("PASS: browser backend is using isolated live Neon PostgreSQL", flush=True)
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
            page.locator("#voice-inventory-open").click()
            page.locator("#voice-inventory-mode").select_option("restock")
            page.locator("#voice-inventory-lang").select_option("kn-IN")
            page.locator("#voice-inventory-text").fill("ಐದು Voice Test Rice ಮತ್ತು ೩ Voice Test Juice")
            page.locator("#voice-inventory-parse").click()
            expect(page.locator("#voice-inventory-rows fieldset")).to_have_count(2)
            expect(page.locator("#voice-inventory-rows [data-field=id]").first).to_have_value(str(saved["Voice Test Rice"]["id"]))
            page.locator("#voice-inventory-save").click()
            expect(page.locator("#voice-inventory-dialog")).not_to_be_visible()
            restocked = {row["name"]:row for row in page.request.get(base+"/api/products").json()}
            assert restocked["Voice Test Rice"]["stock"] == 25
            assert restocked["Voice Test Juice"]["stock"] == 13
            page.locator("#nav-billing").click()
            page.locator("#voice-billing-open").click()
            page.locator("#voice-inventory-lang").select_option("hi-IN")
            page.locator("#voice-inventory-text").fill("दो Voice Test Rice और ३ Voice Test Juice")
            page.locator("#voice-inventory-parse").click()
            expect(page.locator("#voice-inventory-rows fieldset")).to_have_count(2)
            page.locator("#voice-inventory-save").click()
            expect(page.locator("#voice-inventory-dialog")).not_to_be_visible()
            expect(page.locator("#pos-cart-items")).to_contain_text("Voice Test Rice")
            expect(page.locator("#pos-cart-items")).to_contain_text("Voice Test Juice")
            with page.expect_response(lambda response: response.url.endswith("/api/invoices") and response.request.method == "POST") as invoice_response:
                page.locator("button[onclick='checkoutBill()']").click()
            invoice = invoice_response.value.json()
            assert invoice_response.value.status == 201
            assert invoice["subtotal"] == 225
            after = {row["name"]:row for row in page.request.get(base+"/api/products").json()}
            assert after["Voice Test Rice"]["stock"] == 23
            assert after["Voice Test Juice"]["stock"] == 10
            print("PASS: Kannada restock and Hindi bill -> real checkout -> persisted stock deduction")
            page.reload(wait_until="domcontentloaded")
            expect(page.locator("#nav-inventory")).to_be_visible(timeout=15000)
            # Simulated model output exercises the actual review/commit UI,
            # independently of model downloading and inference.
            page.evaluate("""() => {
                window.invenQwen.available = () => true;
                window.invenQwen.generate = async () => JSON.stringify({mode:'restock', items:[{name:'Voice Test Rice',qty:4}]});
            }""")
            page.locator("#nav-inventory").click()
            page.locator("#voice-inventory-open").click()
            page.locator("#voice-inventory-mode").select_option("restock")
            page.locator("#voice-inventory-text").fill("Put four more rice bags in stock")
            page.locator("#voice-inventory-qwen").click()
            expect(page.locator("#voice-inventory-rows fieldset")).to_have_count(1)
            before_confirm = {row["name"]:row for row in page.request.get(base+"/api/products").json()}
            assert before_confirm["Voice Test Rice"]["stock"] == 23
            page.locator("#voice-inventory-save").click()
            expect(page.locator("#voice-inventory-dialog")).not_to_be_visible()
            after_confirm = {row["name"]:row for row in page.request.get(base+"/api/products").json()}
            assert after_confirm["Voice Test Rice"]["stock"] == 27
            print("PASS: simulated Qwen draft -> editable review -> explicit confirmation -> persisted restock",flush=True)
            page.locator("#voice-agent-open").click()
            def command(text):
                page.locator("#voice-agent-text").fill(text)
                page.locator("#voice-agent-plan").click()
            invoice_count = len(page.request.get(base+"/api/invoices").json())
            today_count = page.request.get(base+"/api/dashboard").json()["todayBills"]
            command("show today's sales")
            expect(page.locator("#voice-agent-status")).to_contain_text(f"{today_count} invoices")
            command("change price of Voice Test Rice to 72")
            expect(page.locator("#voice-agent-review")).to_be_visible()
            assert page.request.get(base+"/api/products").json()
            check = {r["name"]:r for r in page.request.get(base+"/api/products").json()}
            assert check["Voice Test Rice"]["price"] == 60
            page.locator("#voice-agent-confirm").click()
            expect(page.locator("#voice-agent-status")).to_contain_text("Confirmed change saved")
            check = {r["name"]:r for r in page.request.get(base+"/api/products").json()}
            assert check["Voice Test Rice"]["price"] == 72
            command("delete product Voice Test Juice")
            expect(page.locator("#voice-agent-review")).to_be_visible()
            page.locator("#voice-agent-close").click()
            assert any(r["name"]=="Voice Test Juice" for r in page.request.get(base+"/api/products").json())
            page.locator("#voice-agent-open").click()
            command("restock 3 Voice Test Rice")
            expect(page.locator("#voice-agent-review")).to_be_visible()
            page.locator("#voice-agent-confirm").click()
            expect(page.locator("#voice-inventory-dialog")).to_be_visible()
            expect(page.locator("#voice-inventory-rows fieldset")).to_have_count(1)
            page.locator("#voice-inventory-save").click()
            expect(page.locator("#voice-inventory-dialog")).not_to_be_visible()
            check = {r["name"]:r for r in page.request.get(base+"/api/products").json()}
            assert check["Voice Test Rice"]["stock"] == 30
            page.locator("#voice-agent-open").click()
            command("delete product Voice Test Juice")
            expect(page.locator("#voice-agent-review")).to_be_visible()
            page.locator("#voice-agent-confirm").click()
            expect(page.locator("#voice-agent-status")).to_contain_text("Confirmed change saved")
            assert not any(r["name"]=="Voice Test Juice" for r in page.request.get(base+"/api/products").json())
            assert len(page.request.get(base+"/api/invoices").json()) == invoice_count
            command("read API keys")
            expect(page.locator("#voice-agent-status")).to_contain_text("Command not recognized")
            expect(page.locator("#voice-agent-review")).not_to_be_visible()
            page.locator("#voice-agent-close").click()
            print("PASS: workspace agent metrics, confirmed price change, cancelled deletion, restock handoff, confirmed deletion, invoice preservation and rejected unsupported access",flush=True)
            browser.close()
            print("PASS: synthetic speech -> editable preview -> explicit confirmation -> real database -> refreshed website -> reload")
    finally:
        server.terminate()
        server.wait(timeout=10)
