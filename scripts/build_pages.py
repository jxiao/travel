"""Package the public app shell without including data or credentials."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_FILES = ("index.html", "styles.css", "fuji.webp", "manifest.webmanifest",
                *(f"icons/travel-{size}.png" for size in (180, 192, 512)), *(f"photos/{name}.jpg" for name in
                ("sensoji", "meiji", "kiyomizu", "fushimi", "dotonbori", "nara", "lake-ashi")))
MODULES = ("api", "booking-windows", "chat", "device-updates", "dining", "explore", "feedback", "ideas", "journey", "locations", "maps", "models", "offline",
           "passkeys", "planner", "recommendation", "restaurants", "route-review", "schedule", "trip-guides", "ui")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-origin", required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "pages")
    args = parser.parse_args()
    origin = urlsplit(args.api_origin)
    if (origin.scheme != "https" or not origin.hostname or origin.username is not None or
            origin.path or origin.query or origin.fragment or origin.geturl() != args.api_origin):
        parser.error("--api-origin must be an HTTPS origin, such as https://travel-api.example.com")
    site = ROOT / "site"
    files = [*PUBLIC_FILES, *(f"assets/{module}.js" for module in MODULES)]
    for file in files:
        path = site / file
        if path.is_symlink() or not path.is_file():
            parser.error(f"Missing or invalid public file: {file}. Run npm run build first.")
    args.output.mkdir(parents=True, exist_ok=False)
    for file in files:
        target = args.output / file
        target.parent.mkdir(exist_ok=True)
        shutil.copyfile(site / file, target)
    (args.output / "runtime.json").write_text(json.dumps({"apiOrigin": args.api_origin}) + "\n")
    shell = (ROOT / "scripts" / "service_worker.js").read_text()
    files.append("runtime.json")
    digest = hashlib.sha256(shell.encode())
    for file in files:
        digest.update(file.encode())
        digest.update((args.output / file).read_bytes())
    (args.output / "service-worker.js").write_text(
        'const cachePrefix = "travel-journal:" + self.registration.scope + ":";\n'
        f'const cacheName = cachePrefix + "{digest.hexdigest()[:16]}";\n'
        f"const files = {json.dumps(files)};\n" + shell
    )
    (args.output / ".nojekyll").touch()


if __name__ == "__main__":
    main()
