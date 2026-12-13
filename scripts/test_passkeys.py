"""Exercise the hosted UI and local Worker with Chromium, Playwright and fictional data.

Run npm ci && npm run build, then python3 scripts/test_passkeys.py.
Install the Python playwright package and Chromium first.
"""
import base64
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://journal.test"
API = "https://api.journal.test"
WRANGLER = ROOT / "node_modules/.bin/wrangler"


def run(folder):
    config = json.loads((ROOT / "wrangler.jsonc").read_text())
    accounts = {"first": "x" * 32, "second": "y" * 32}
    config.update(main=str(ROOT / "worker/index.ts"), vars={
        "TRAVEL_FRONTEND_ORIGIN": ORIGIN, "TRAVEL_PASSKEYS": "1",
        "TRAVEL_ACCOUNTS": json.dumps([
            {"username": name, "digest": hashlib.sha256(password.encode()).hexdigest()}
            for name, password in accounts.items()
        ]),
    })
    config["d1_databases"][0]["migrations_dir"] = str(ROOT / "worker/migrations")
    path = folder / "config.json"
    path.write_text(json.dumps(config))
    flags = ["--config", path, "--local", "--persist-to", folder / "state"]
    env = dict(os.environ, WRANGLER_SEND_METRICS="false", XDG_CONFIG_HOME=str(folder))
    subprocess.run([WRANGLER, "d1", "migrations", "apply", "travel-journal", *flags], env=env, check=True)
    seed = folder / "seed.sql"
    subprocess.run(["python3", "scripts/prepare_worker.py", "seed", "--data-dir", "examples/trips", "--out", seed], check=True)
    with seed.open("a") as stream:
        stream.write("""UPDATE trip_seeds SET document=json_set(document,'$.activities[1].time','14:00') WHERE id='sample';""")
    subprocess.run([WRANGLER, "d1", "execute", "travel-journal", *flags, "--file", seed], env=env, check=True)
    pages = folder / "pages"
    subprocess.run(["python3", "scripts/build_pages.py", "--api-origin", API, "--output", pages], check=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    local = f"http://127.0.0.1:{port}"
    worker = subprocess.Popen([WRANGLER, "dev", *flags, "--ip", "127.0.0.1", "--port", str(port)], env=env)
    try:
        for _ in range(100):
            try:
                with urlopen(local + "/healthz", timeout=1):
                    break
            except (URLError, TimeoutError):
                if worker.poll() is not None:
                    raise RuntimeError("Local Worker stopped")
                time.sleep(0.1)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
            check(browser, local, pages, accounts, folder)
            browser.close()
    finally:
        worker.terminate()
        worker.wait(timeout=15)


def check(browser, local, pages, accounts, folder):
    context = browser.new_context(service_workers="block")
    page = context.new_page()
    last_login = {}

    def serve(route):
        path = urlsplit(route.request.url).path
        if route.request.url.startswith(API + "/"):
            response = route.fetch(url=local + path)
            if path == "/api/passkeys/login/finish" and response.ok:
                last_login.update(assertion=route.request.post_data_json, token=response.json()["token"])
            route.fulfill(response=response)
        elif route.request.url.startswith(ORIGIN + "/"):
            asset = pages / (path.lstrip("/") or "index.html")
            route.fulfill(body=asset.read_bytes(), content_type=mimetypes.guess_type(asset)[0])
        elif route.request.url == "https://sub.journal.test/":
            route.fulfill(content_type="text/html", body="<title>Test origin</title>")
        else:
            route.abort()

    context.route("**/*", serve)
    cdp = context.new_cdp_session(page)
    cdp.send("WebAuthn.enable")
    cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
        "protocol": "ctap2", "transport": "internal", "hasResidentKey": True,
        "hasUserVerification": True, "isUserVerified": True, "automaticPresenceSimulation": True,
    }})
    page.goto(ORIGIN)
    page.get_by_label("Username").fill("first")
    page.get_by_label("Password", exact=True).fill(accounts["first"])
    page.get_by_role("button", name="Sign in", exact=True).click()
    page.get_by_role("button", name="Passkeys", exact=True).click()
    page.get_by_role("button", name="Add a passkey").click()
    expect(page.locator("#passkey-status")).to_have_text("Passkey added.")
    page.get_by_role("button", name="Close", exact=True).click()
    page.get_by_role("button", name="Sign out").click()
    page.get_by_role("button", name="Sign in with a passkey").click()
    expect(page.locator("#trip-name")).to_contain_text("Sample")

    def post(path, data, authorization="", origin=ORIGIN):
        headers = {"Origin": origin, "X-Travel-Edit": "1", "Content-Type": "application/json"}
        if authorization:
            headers["Authorization"] = authorization
        request = Request(local + "/api/" + path, data=json.dumps(data).encode(), headers=headers)
        try:
            response = urlopen(request)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    assertion = last_login["assertion"]
    assert post("passkeys/login/finish", assertion)[0] == 401
    assert post("passkeys/login/start", {}, origin="https://other.test")[0] == 403
    owner = "Bearer " + last_login["token"]
    basic = base64.b64encode(("second:" + accounts["second"]).encode()).decode()
    second = "Bearer " + post("session", {}, "Basic " + basic)[1]["token"]
    note = {"id": "00000000-0000-4000-8000-000000000001", "note": "Fictional suggestion", "stop": "sample-market-stop"}
    assert post("feedback/sample", note)[0] == 401
    assert post("feedback/missing", note, owner)[0] == 404
    assert post("feedback/sample", {**note, "stop": "missing"}, owner)[0] == 404
    assert post("feedback/sample", note, owner)[0] == 200
    assert post("feedback/sample", note, owner)[0] == 200
    for account, count in [(owner, 1), (second, 0)]:
        request = Request(local + "/api/feedback/sample", headers={"Authorization": account, "Origin": ORIGIN})
        with urlopen(request) as response:
            assert len(json.load(response)) == count
    move = {"action": "move", "activity": "sample-market-stop", "day": "2090-06-04", "period": "Evening"}
    optional = {"action": "activity-preference", "activity": move["activity"], "preference": "optional", "enabled": True}
    assert post("plan/sample", optional, owner)[0] == 409
    assert post("plan/sample", move, owner)[0] == 200
    assert post("plan/sample", optional, owner)[0] == 200
    assert post("plan/sample", {**optional, "activity": "sample-arrival"}, owner)[0] == 409
    assert post("plan/sample", {"action": "reservation", "activity": move["activity"], "reservation": "Walk-in"}, owner)[0] == 200
    device_request = {"action": "status", "endpoint": "https://web.push.apple.com/fictional-device"}
    assert post("push/sample", device_request)[0] == 401
    assert post("push/missing", device_request, owner)[0] == 404
    assert post("push/sample", device_request, owner)[1]["enabled"] is False
    assert post("push/sample", {**device_request, "action": "enable"}, owner)[0] == 403
    assert post("push/sample", device_request, owner, origin="https://other.test")[0] == 403
    key = assertion["response"]["id"]
    assert post("passkeys/list", {}, second)[1]["keys"] == []
    assert post("passkeys/remove", {"id": key}, second)[0] == 401
    assert post("passkeys/register/start", {})[0] == 401
    start = post("passkeys/login/start", {})[1]
    assert post("passkeys/login/finish", {**assertion, "flow": start["flow"]})[0] == 401

    def fresh_assertion():
        start = post("passkeys/login/start", {})[1]
        credential = page.evaluate("""async options => (await navigator.credentials.get({
          publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options)
        })).toJSON()""", start["options"])
        return {"response": credential, "flow": start["flow"]}

    wrong_owner = fresh_assertion()
    wrong_owner["response"]["response"]["userHandle"] = "b3RoZXI"
    assert post("passkeys/login/finish", wrong_owner)[0] == 401
    unknown_key = fresh_assertion()
    unknown_key["response"]["id"] = "b3RoZXI"
    assert post("passkeys/login/finish", unknown_key)[0] == 401
    # This subdomain can request an assertion for the parent RP ID. Its signed origin differs.
    page.goto("https://sub.journal.test/")
    assert post("passkeys/login/finish", fresh_assertion())[0] == 401
    page.goto(ORIGIN)
    expired = fresh_assertion()
    for database in (folder / "state").rglob("*.sqlite"):
        with sqlite3.connect(database) as connection:
            if connection.execute("SELECT 1 FROM sqlite_master WHERE name='passkey_challenges'").fetchone():
                connection.execute("UPDATE passkey_challenges SET expires_at=0 WHERE flow=?", (expired["flow"],))
                connection.execute("UPDATE sessions SET expires_at=expires_at-600000")
                break
    assert post("passkeys/login/finish", expired)[0] == 401
    assert post("passkeys/register/start", {}, owner)[0] == 403
    owner = "Bearer " + post("session", {}, "Basic " + base64.b64encode(("first:" + accounts["first"]).encode()).decode())[1]["token"]
    assert post("passkeys/remove", {"id": key}, owner)[0] == 200
    assert post("passkeys/list", {}, owner)[1]["keys"] == []


if __name__ == "__main__":
    os.chdir(ROOT)
    with tempfile.TemporaryDirectory() as temp:
        run(Path(temp))
    print("Passkey integration checks passed.")
