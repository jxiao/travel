"""Test the running loopback stage; only the browser push provider and permission prompt are simulated."""
import base64
import hashlib
import ssl
import subprocess
import argparse
import json
from pathlib import Path
import shutil
from playwright.sync_api import expect, sync_playwright

BASE = "https://localhost:3144/"
MOCK_PROVIDER = """
Object.defineProperty(Notification, 'permission', { get: () => window.testPermission ?? 'default' });
Notification.requestPermission = async () => window.testPermission ?? 'granted';
PushManager.prototype.getSubscription = async () => window.mockSub ?? null;
PushManager.prototype.subscribe = async () => {
  const key = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const keys = { p256dh: encode(await crypto.subtle.exportKey('raw', key.publicKey)),
                 auth: encode(crypto.getRandomValues(new Uint8Array(16))) };
  return window.mockSub = {
    endpoint: 'https://web.push.apple.com/fixture-' + crypto.randomUUID(), expirationTime: null,
    toJSON: () => ({ keys }), unsubscribe: async () => { window.mockSub = null; return true; }
  };
};
"""


def login(page, user):
    page.get_by_label("Username").fill(user["username"])
    page.get_by_label("Password", exact=True).fill(user["password"])
    page.get_by_role("button", name="Sign in", exact=True).press("Enter")
    expect(page.locator("#trip-name")).to_have_text("Sample Weekend")


def check(context, users, width):
    context.add_init_script(MOCK_PROVIDER)
    page = context.new_page()
    for resource in ["catalog", "trip/sample", "plan/sample", "feedback/sample", "push/sample"]:
        assert context.request.get(BASE + "api/" + resource).status == 401
    page.goto(BASE + "#updates")
    expect(page.locator("#sign-in")).to_be_visible()
    login(page, users[0])
    assert page.url == BASE + "#updates"
    enable = page.get_by_role("button", name="Enable on this device")
    page.evaluate("window.testPermission = 'denied'")
    enable.click()
    expect(page.locator("#content")).to_contain_text("blocked in this device")
    page.evaluate("window.testPermission = 'granted'")
    enable.click()
    page.get_by_text("Mute this device", exact=True).click()
    expect(page.get_by_text("Muted.", exact=True)).to_be_visible()
    page.get_by_text("Resume this device", exact=True).click()
    page.get_by_text("Disable on this device", exact=True).click()
    expect(page.get_by_text("Off on this device.", exact=True)).to_be_visible()

    page.get_by_text("More", exact=True).click()
    page.get_by_text("Send app feedback", exact=True).click()
    note = "Fictional stage check " + str(width)
    page.get_by_label("Private note").fill(note)
    page.get_by_role("button", name="Send", exact=True).click()
    page.get_by_role("button", name="Done").click()
    page.get_by_text("Your feedback", exact=True).click()
    expect(page.locator("#content")).to_contain_text(note)
    page.get_by_role("link", name="Itinerary", exact=True).click()
    expect(page.locator(".journey-stop").first).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_role("button", name="Next day", exact=True).press("Enter")
    expect(page.get_by_label("Jump to day")).to_have_value("2090-06-04")
    page.get_by_role("link", name="Explore", exact=True).click()
    search = page.get_by_role("searchbox")
    search.fill("No match")
    page.get_by_text("Filters", exact=True).click()
    page.get_by_text("Clear filters", exact=True).press("Enter")
    assert not search.input_value()

    if width == 390:
        page.goto(BASE + "#offline")
        page.get_by_label("Offline passphrase").fill("fictional-offline-only")
        page.get_by_role("button", name="Save offline copy").click()
        expect(page.locator("#offline")).to_contain_text("Offline copy ready", timeout=20000)
        page.reload()
        context.set_offline(True)
        page.goto(BASE + "?offline=1")
        page.get_by_label("Offline passphrase").fill("fictional-offline-only")
        page.locator(".offline-form button").click()
        expect(page.locator(".journey-stop").first).to_be_visible()
        assert not page.get_by_role("button", name="Change plan").count()
        context.set_offline(False)
        page.goto(BASE + "#trip")
    page.get_by_role("button", name="Sign out").click()
    expect(page.locator("#sign-in")).to_be_visible()
    page.goto(BASE + "#updates")
    login(page, users[1])
    page.get_by_text("More", exact=True).click()
    page.get_by_text("Your feedback", exact=True).click()
    expect(page.get_by_text("No feedback yet.", exact=True)).to_be_visible()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path, help="Private fixture directory printed by stage_push_local.py")
    stage = parser.parse_args().stage
    users = json.loads((stage / "test-accounts.json").read_text())
    assert [u["username"] for u in users] == ["sample-one", "sample-two"]
    with sync_playwright() as playwright:
        # Chromium's service-worker process verifies TLS separately. Trust only the local server key.
        cert = ssl.get_server_certificate(("localhost", 3144)).encode()
        public = subprocess.check_output(["openssl", "x509", "-pubkey", "-noout"], input=cert)
        der = subprocess.check_output(["openssl", "pkey", "-pubin", "-outform", "DER"], input=public)
        pin = base64.b64encode(hashlib.sha256(der).digest()).decode()
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"),
                                             args=["--ignore-certificate-errors-spki-list=" + pin])
        for width in [320, 390, 1280]:
            # The disposable localhost server uses Wrangler's development TLS certificate.
            context = browser.new_context(ignore_https_errors=True, viewport={"width": width, "height": 830})
            check(context, users, width)
            context.close()
            print(f"Passed HTTPS staging checks at {width}px.")
        browser.close()
