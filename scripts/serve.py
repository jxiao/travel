"""Serve the travel guide and its shared itinerary edits."""
import argparse
import json
import os
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
DEFAULT_DATA = ROOT / "var" / "trips"
PERIODS = {"Morning", "Afternoon", "Evening"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS moves (
    trip TEXT, activity TEXT, day TEXT, period TEXT, PRIMARY KEY (trip, activity)
);
CREATE TABLE IF NOT EXISTS additions (
    trip TEXT, place TEXT, day TEXT, period TEXT, PRIMARY KEY (trip, place)
);
CREATE TABLE IF NOT EXISTS visited (
    trip TEXT, place TEXT, PRIMARY KEY (trip, place)
);
"""


class RequestError(Exception):
    def __init__(self, status, message):
        self.status = status
        self.message = message


class Store:
    def __init__(self, filename):
        self.filename = filename
        filename.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA)

    def connect(self):
        conn = sqlite3.connect(self.filename, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    @staticmethod
    def snapshot(conn, trip):
        return {
            "moves": [dict(row) for row in conn.execute("SELECT activity, day, period FROM moves WHERE trip = ?", (trip,))],
            "additions": [dict(row) for row in conn.execute("SELECT place, day, period FROM additions WHERE trip = ?", (trip,))],
            "visited": [row["place"] for row in conn.execute("SELECT place FROM visited WHERE trip = ?", (trip,))],
        }

    def read(self, trip):
        with self.connect() as conn:
            conn.execute("BEGIN")
            return self.snapshot(conn, trip)

    def change(self, trip, data):
        trip_id = trip["id"]
        action = data.get("action")
        place = data.get("place")
        activity = data.get("activity")
        if not isinstance(action, str):
            raise RequestError(400, "Choose an itinerary action.")
        places = {record["id"] for record in trip["places"]}
        activities = {record["id"]: record for record in trip["activities"]}
        if action in {"visit", "add"} and (not isinstance(place, str) or place not in places):
            raise RequestError(404, "Saved place not found.")
        day, period = data.get("day"), data.get("period")
        if action in {"add", "move"} and (
            not isinstance(day, str) or day not in {record["date"] for record in trip["days"]}
            or not isinstance(period, str) or period not in PERIODS
        ):
            raise RequestError(400, "Choose a valid itinerary day and time of day.")
        with self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if action == "visit":
                if data.get("visited") is True:
                    conn.execute("INSERT OR IGNORE INTO visited VALUES (?, ?)", (trip_id, place))
                elif data.get("visited") is False:
                    conn.execute("DELETE FROM visited WHERE trip = ? AND place = ?", (trip_id, place))
                else:
                    raise RequestError(400, "Choose a visited status.")
            elif action == "add":
                scheduled = any(record.get("place") == place and record["status"] not in {"Canceled", "Optional"}
                                for record in trip["activities"])
                if scheduled or not conn.execute(
                    "INSERT OR IGNORE INTO additions VALUES (?, ?, ?, ?)", (trip_id, place, day, period)
                ).rowcount:
                    raise RequestError(409, "This place is already on the itinerary.")
            elif action == "move":
                record = activities.get(activity) if isinstance(activity, str) else None
                if record:
                    if record.get("booking") or record["status"] in {"Booked", "Canceled"} or record.get("flexibility") == "Fixed reservation":
                        raise RequestError(409, "Fixed reservations can only be changed with the provider.")
                    conn.execute("""INSERT INTO moves VALUES (?, ?, ?, ?)
                                    ON CONFLICT(trip, activity) DO UPDATE SET day = excluded.day, period = excluded.period""",
                                 (trip_id, activity, day, period))
                elif isinstance(activity, str) and activity.startswith("saved:"):
                    result = conn.execute("UPDATE additions SET day = ?, period = ? WHERE trip = ? AND place = ?",
                                          (day, period, trip_id, activity.removeprefix("saved:")))
                    if not result.rowcount:
                        raise RequestError(404, "Activity not found.")
                else:
                    raise RequestError(404, "Activity not found.")
            else:
                raise RequestError(400, "Unknown itinerary action.")
            return self.snapshot(conn, trip_id)


def load_catalog(data_dir):
    return json.loads((data_dir / "trips.json").read_text())


def find_trip(data_dir, trip_id):
    catalog = load_catalog(data_dir)
    if not any(entry["id"] == trip_id for entry in catalog["trips"]):
        raise RequestError(404, "Trip not found.")
    return json.loads((data_dir / f"{trip_id}.json").read_text())


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def api(self, write=False):
        path = urlsplit(self.path).path
        try:
            if self.headers.get("Sec-Fetch-Site") == "cross-site" and (
                not self.server.frontend_origin or self.headers.get("Origin") != self.server.frontend_origin
            ):
                raise RequestError(403, "This request must come from the itinerary.")
            if path == "/api/catalog" and not write:
                return self.send_json(load_catalog(self.server.data_dir))
            if path.startswith("/api/trip/") and not write:
                return self.send_json(find_trip(self.server.data_dir, path.removeprefix("/api/trip/")))
            if path == "/api/config" and not write:
                return self.send_json({"maps": {"key": os.environ.get("TRAVEL_MAPS_BROWSER_KEY", ""),
                                               "mapId": os.environ.get("TRAVEL_MAPS_MAP_ID", "")}})
            if not path.startswith("/api/plan/"):
                raise RequestError(404, "Endpoint not found.")
            trip = find_trip(self.server.data_dir, path.removeprefix("/api/plan/"))
            if not write:
                return self.send_json(self.server.store.read(trip["id"]))
            if self.headers.get("X-Travel-Edit") != "1":
                raise RequestError(403, "This request must come from the itinerary.")
            if self.headers.get_content_type() != "application/json":
                raise RequestError(415, "Send a JSON itinerary update.")
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 4096:
                    raise ValueError
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise ValueError
            except (ValueError, UnicodeError):
                raise RequestError(400, "Invalid itinerary update.") from None
            return self.send_json(self.server.store.change(trip, data))
        except RequestError as error:
            return self.send_json({"error": error.message}, error.status)
        except (OSError, json.JSONDecodeError):
            return self.send_json({"error": "Private trip data is unavailable."}, 503)
        except sqlite3.Error:
            return self.send_json({"error": "Could not access shared edits. Try again shortly."}, 503)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/healthz":
            return self.send_json({"status": "ok"})
        if path.startswith("/api/"):
            return self.api()
        return super().do_GET()

    def do_POST(self):
        self.api(write=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=3000)
    parser.add_argument("--database", type=Path, default=Path(os.environ.get("TRAVEL_DB", ROOT / "var" / "travel.sqlite3")))
    parser.add_argument("--data-dir", type=Path, default=Path(os.environ.get("TRAVEL_DATA_DIR", DEFAULT_DATA)))
    args = parser.parse_args()
    for path in (args.data_dir, args.database):
        if path.resolve().is_relative_to(SITE.resolve()):
            parser.error("Private trip data and the database must be outside the web root.")
    if not (args.data_dir / "trips.json").is_file():
        parser.error("No trip catalog found. Set TRAVEL_DATA_DIR or use --data-dir examples/trips.")

    server = ThreadingHTTPServer((args.bind, args.port), Handler)
    server.store = Store(args.database)
    server.data_dir = args.data_dir
    server.frontend_origin = os.environ.get("TRAVEL_FRONTEND_ORIGIN", "")
    print(f"Travel Journal listening on {args.bind}:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
