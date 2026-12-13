"""Serve a disposable, fictional-only HTTPS stage on loopback using Wrangler and Node 24."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "examples" / "trips"
WRANGLER = ROOT / "node_modules" / ".bin" / "wrangler"
ORIGIN = "https://localhost:3144"


def public_coordinate(value):
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def prepare(stage):
    accounts = [{"username": name, "password": secrets.token_urlsafe(24)} for name in ("sample-one", "sample-two")]
    (stage / "test-accounts.json").write_text(json.dumps(accounts))
    digests = [{"username": user["username"], "digest": hashlib.sha256(user["password"].encode()).hexdigest()}
               for user in accounts]
    generate = """const {privateKey} = require('node:crypto').generateKeyPairSync('ec', {namedCurve:'prime256v1'});
                  process.stdout.write(JSON.stringify(privateKey.export({format:'jwk'})));"""
    jwk = json.loads(subprocess.check_output(["node", "-e", generate]))
    public_point = b"\x04" + public_coordinate(jwk["x"]) + public_coordinate(jwk["y"])
    public_key = base64.urlsafe_b64encode(public_point).decode().rstrip("=")
    (stage / ".dev.vars").write_text(
        "TRAVEL_ACCOUNTS='" + json.dumps(digests) + "'\nPUSH_PRIVATE_JWK='" + json.dumps(jwk) + "'\n"
    )
    config = {
        "name": "travel-journal-push-stage", "main": str(ROOT / "worker/index.ts"),
        "compatibility_date": json.loads((ROOT / "wrangler.jsonc").read_text())["compatibility_date"],
        "workers_dev": False, "preview_urls": False,
        "assets": {"directory": str(stage / "shell"), "run_worker_first": ["/api/*", "/healthz"],
                   "html_handling": "none"},
        "vars": {"TRAVEL_FRONTEND_ORIGIN": ORIGIN, "PUSH_PUBLIC_KEY": public_key,
                 "PUSH_ENROLL": "1", "PUSH_DELIVER": "0", "TRAVEL_PASSKEYS": "0"},
        "d1_databases": [{"binding": "TRAVEL_DB", "database_name": "travel-journal-push-stage",
                          "database_id": str(uuid.uuid4()), "migrations_dir": str(ROOT / "worker/migrations")}],
    }
    path = stage / "stage-local.json"
    path.write_text(json.dumps(config))
    return path


def main():
    os.chdir(ROOT)
    os.umask(0o077)
    (ROOT / "var").mkdir(exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix="push-stage-", dir=ROOT / "var"))
    config = prepare(stage)
    # The local CLI needs no Cloudflare account, credentials or remote resources.
    env = {key: value for key, value in os.environ.items() if not key.startswith(("CLOUDFLARE_", "CF_", "PUSH_", "TRAVEL_"))}
    env.update(XDG_CONFIG_HOME=str(stage / "cli-config"), WRANGLER_SEND_METRICS="false")
    def run(args):
        subprocess.run(args, env=env, check=True)
    run(["npm", "run", "build"])
    run([sys.executable, "scripts/build_pages.py", "--api-origin", ORIGIN, "--output", stage / "shell"])
    # Serve both URLs directly. A redirected index.html cannot satisfy an offline navigation.
    (stage / "shell" / "_redirects").write_text("/ /index.html 200\n")
    run([sys.executable, "scripts/prepare_worker.py", "seed", "--data-dir", FIXTURES, "--out", stage / "fixture.sql"])
    options = ["--config", config, "--local", "--persist-to", stage / "local-state"]
    run([WRANGLER, "d1", "migrations", "apply", "travel-journal-push-stage", *options])
    run([WRANGLER, "d1", "execute", "travel-journal-push-stage", *options, "--file", stage / "fixture.sql"])
    print(f"Private fixture directory: {stage}", flush=True)
    run([WRANGLER, "dev", *options, "--ip", "127.0.0.1", "--port", "3144", "--local-protocol", "https"])


if __name__ == "__main__":
    main()
