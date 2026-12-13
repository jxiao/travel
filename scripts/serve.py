"""Serve the travel guide and its shared itinerary edits."""
import argparse
import json
import os
import re
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
DEFAULT_DATA = ROOT / "var" / "trips"
IDEAS_SCHEMA = ROOT / "worker" / "migrations" / "0002_ideas.sql"
CHECKLIST_SCHEMA = ROOT / "worker" / "migrations" / "0003_checklist.sql"
PREFERENCES_SCHEMA = ROOT / "worker" / "migrations" / "0004_activity_preferences.sql"
TRAINING_SCHEMA = ROOT / "worker" / "migrations" / "0006_training_and_activity_states.sql"
IDEA_ID = re.compile(r"idea:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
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


def locked(record):
    return (record.get("booking") or record["status"] in {"Booked", "Fixed event", "Canceled"}
            or record.get("flexibility") == "Fixed reservation")


class Store:
    def __init__(self, filename):
        self.filename = filename
        filename.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA + IDEAS_SCHEMA.read_text() + CHECKLIST_SCHEMA.read_text()
                               + "CREATE TABLE IF NOT EXISTS stop_reservations (trip TEXT, activity TEXT, reservation TEXT, PRIMARY KEY(trip,activity));"
                               + PREFERENCES_SCHEMA.read_text() + TRAINING_SCHEMA.read_text())

    def connect(self):
        conn = sqlite3.connect(self.filename, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    @staticmethod
    def snapshot(conn, trip):
        ideas = conn.execute(
            "SELECT id, title, city, notes, address, url, revision, day, period, visited FROM ideas WHERE trip = ? ORDER BY title COLLATE NOCASE, id",
            (trip,),
        ).fetchall()
        return {
            "reservations": [dict(row) for row in conn.execute("SELECT activity,reservation FROM stop_reservations WHERE trip=?", (trip,))],
            "moves": [dict(row) for row in conn.execute("SELECT activity, day, period FROM moves WHERE trip = ?", (trip,))],
            "additions": [dict(row) for row in conn.execute("SELECT place, day, period FROM additions WHERE trip = ?", (trip,))]
                         + [{"place": row["id"], "day": row["day"], "period": row["period"]} for row in ideas if row["day"]],
            "visited": [row["place"] for row in conn.execute("SELECT place FROM visited WHERE trip = ?", (trip,))]
                       + [row["id"] for row in ideas if row["visited"]],
            "ideas": [{key: row[key] for key in ("id", "title", "city", "notes", "address", "url", "revision")} for row in ideas],
            "checklist": [{"task": row["task"], "done": bool(row["done"])} for row in conn.execute(
                "SELECT task, done FROM task_states WHERE trip = ? ORDER BY task", (trip,))],
            "activityPreferences": [{"activity": row["activity"], "optional": bool(row["optional"]), "priority": bool(row["priority"])}
                                    for row in conn.execute("SELECT activity, optional, priority FROM activity_preferences WHERE trip = ? ORDER BY activity", (trip,))],
            "activityStates": [dict(row) for row in conn.execute(
                "SELECT activity, state FROM activity_states WHERE trip = ? ORDER BY activity", (trip,))],
            "training": [dict(row) for row in conn.execute(
                "SELECT day, traveler, notes FROM training_windows WHERE trip = ? ORDER BY day, traveler", (trip,))],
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
        idea = isinstance(place, str) and IDEA_ID.fullmatch(place)
        places = {record["id"] for record in trip["places"]}
        activities = {record["id"]: record for record in trip["activities"]}
        if action in {"visit", "add"} and not idea and (not isinstance(place, str) or place not in places):
            raise RequestError(404, "Saved place not found.")
        day, period = data.get("day"), data.get("period")
        if action in {"add", "move"} and (
            not isinstance(day, str) or day not in {record["date"] for record in trip["days"]}
            or not isinstance(period, str) or period not in PERIODS
        ):
            raise RequestError(400, "Choose a valid itinerary day and time of day.")
        with self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if action == "training":
                traveler, notes = data.get("traveler"), data.get("notes")
                entry = next((entry for entry in trip["days"] if entry["date"] == day), None)
                if not entry or not isinstance(traveler, str) or traveler not in entry.get("training", {}):
                    raise RequestError(404, "Training window could not be found.")
                if (not isinstance(notes, str) or not notes.strip() or "\x00" in notes
                        or len(notes.strip().encode("utf-16-le", errors="surrogatepass")) > 800):
                    raise RequestError(400, "Enter a training window or rest note of up to 400 characters.")
                conn.execute("INSERT INTO training_windows (trip, day, traveler, notes) VALUES (?, ?, ?, ?)"
                             " ON CONFLICT(trip, day, traveler) DO UPDATE SET notes = excluded.notes",
                             (trip_id, day, traveler, notes.strip()))
            elif action == "activity-state":
                state = data.get("state")
                if not isinstance(activity, str) or "state" not in data or state not in (None, "planned", "booked", "skipped"):
                    raise RequestError(400, "Choose a valid activity status.")
                record = activities.get(activity)
                if record and locked(record):
                    raise RequestError(409, "This commitment is locked.")
                if not record and not activity.startswith("saved:"):
                    raise RequestError(404, "Activity not found.")
                if state is None:
                    conn.execute("DELETE FROM activity_states WHERE trip = ? AND activity = ?", (trip_id, activity))
                else:
                    if not record:
                        saved = activity.removeprefix("saved:")
                        if not conn.execute("SELECT 1 FROM additions WHERE trip = ? AND place = ? UNION ALL"
                                            " SELECT 1 FROM ideas WHERE trip = ? AND id = ? AND day IS NOT NULL",
                                            (trip_id, saved, trip_id, saved)).fetchone():
                            raise RequestError(409, "This stop is no longer scheduled.")
                    conn.execute("INSERT INTO activity_states (trip, activity, state) VALUES (?, ?, ?)"
                                 " ON CONFLICT(trip, activity) DO UPDATE SET state = excluded.state", (trip_id, activity, state))
            elif action == "reservation":
                value = data.get("reservation")
                if value not in ("Walk-in", "Needs booking") or not isinstance(activity, str):
                    raise RequestError(400, "Choose a reservation status.")
                record = activities.get(activity)
                saved = activity.removeprefix("saved:") if activity.startswith("saved:") else ""
                if ((record and locked(record)) or (not record and not conn.execute(
                        "SELECT 1 FROM additions WHERE trip=? AND place=? UNION ALL SELECT 1 FROM ideas WHERE trip=? AND id=? AND day IS NOT NULL",
                        (trip_id, saved, trip_id, saved)).fetchone()) or conn.execute(
                        "SELECT 1 FROM activity_states WHERE trip=? AND activity=? AND state='booked'", (trip_id, activity)).fetchone()):
                    raise RequestError(409, "Refresh the stop before changing its reservation.")
                conn.execute("INSERT OR REPLACE INTO stop_reservations VALUES(?,?,?)", (trip_id, activity, value))
            elif action == "set-task":
                task, done = data.get("task"), data.get("done")
                if not isinstance(task, str) or not any(entry["id"] == task and entry["status"] != "Canceled" for entry in trip["tasks"]):
                    raise RequestError(404, "Checklist item not found.")
                if not isinstance(done, bool):
                    raise RequestError(400, "Choose a checklist status.")
                conn.execute("INSERT INTO task_states (trip, task, done) VALUES (?, ?, ?)"
                             " ON CONFLICT(trip, task) DO UPDATE SET done = excluded.done", (trip_id, task, done))
            elif action == "activity-preference":
                preference, enabled = data.get("preference"), data.get("enabled")
                if preference not in ("optional", "priority") or not isinstance(enabled, bool) or not isinstance(activity, str):
                    raise RequestError(400, "Choose a valid plan preference.")
                record = activities.get(activity)
                if not record and activity.startswith("saved:"):
                    saved = activity.removeprefix("saved:")
                    scheduled = conn.execute("SELECT 1 FROM additions WHERE trip = ? AND place = ? UNION ALL"
                                             " SELECT 1 FROM ideas WHERE trip = ? AND id = ? AND day IS NOT NULL",
                                             (trip_id, saved, trip_id, saved)).fetchone()
                    if not scheduled:
                        raise RequestError(409, "This stop is no longer scheduled.")
                elif (not record or locked(record) or record["status"] == "Optional"
                        or (preference == "optional" and record.get("time") and not conn.execute(
                            "SELECT 1 FROM moves WHERE trip=? AND activity=? AND (day<>? OR period<>?)",
                            (trip_id, activity, record["date"], record["period"])).fetchone())):
                    raise RequestError(409, "Only flexible activities can be changed this way.")
                conn.execute(f"INSERT INTO activity_preferences (trip, activity, {preference}) VALUES (?, ?, ?)"
                             f" ON CONFLICT(trip, activity) DO UPDATE SET {preference} = excluded.{preference}",
                             (trip_id, activity, enabled))
            elif action == "unschedule" and not idea:
                if not isinstance(place, str) or place not in places:
                    raise RequestError(404, "Saved place not found.")
                conn.execute("DELETE FROM additions WHERE trip = ? AND place = ?", (trip_id, place))
                conn.execute("DELETE FROM activity_states WHERE trip = ? AND activity = ?", (trip_id, "saved:" + place))
            elif action in {"save-idea", "delete-idea", "unschedule"}:
                if not idea:
                    raise RequestError(400, "Invalid idea. Reopen the form and try again.")
                self.change_idea(conn, trip, place, data)
            elif action == "visit" and idea:
                if not isinstance(data.get("visited"), bool):
                    raise RequestError(400, "Choose a visited status.")
                if not conn.execute("UPDATE ideas SET visited = ? WHERE trip = ? AND id = ?",
                                    (data["visited"], trip_id, place)).rowcount:
                    raise RequestError(404, "Idea not found. Reload the trip to see the latest changes.")
            elif action == "visit":
                if data.get("visited") is True:
                    conn.execute("INSERT OR IGNORE INTO visited VALUES (?, ?)", (trip_id, place))
                elif data.get("visited") is False:
                    conn.execute("DELETE FROM visited WHERE trip = ? AND place = ?", (trip_id, place))
                else:
                    raise RequestError(400, "Choose a visited status.")
            elif action == "add" and idea:
                if not conn.execute("UPDATE ideas SET day = ?, period = ? WHERE trip = ? AND id = ? AND day IS NULL",
                                    (day, period, trip_id, place)).rowcount:
                    raise RequestError(409, "This idea changed or was scheduled. Reload the trip to see the latest changes.")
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
                    if locked(record):
                        raise RequestError(409, "Fixed reservations can only be changed with the provider.")
                    conn.execute("""INSERT INTO moves VALUES (?, ?, ?, ?)
                                    ON CONFLICT(trip, activity) DO UPDATE SET day = excluded.day, period = excluded.period""",
                                 (trip_id, activity, day, period))
                elif isinstance(activity, str) and activity.startswith("saved:"):
                    saved_place = activity.removeprefix("saved:")
                    if IDEA_ID.fullmatch(saved_place):
                        result = conn.execute("UPDATE ideas SET day = ?, period = ? WHERE trip = ? AND id = ? AND day IS NOT NULL",
                                              (day, period, trip_id, saved_place))
                        if not result.rowcount:
                            raise RequestError(409, "This idea is no longer on the itinerary. Reload the trip to see the latest changes.")
                    else:
                        result = conn.execute("UPDATE additions SET day = ?, period = ? WHERE trip = ? AND place = ?",
                                              (day, period, trip_id, saved_place))
                        if not result.rowcount:
                            raise RequestError(404, "Activity not found.")
                else:
                    raise RequestError(404, "Activity not found.")
            else:
                raise RequestError(400, "Unknown itinerary action.")
            return self.snapshot(conn, trip_id)


    @staticmethod
    def change_idea(conn, trip_data, place, data):
        trip = trip_data["id"]
        action = data["action"]
        if action == "unschedule":
            if not conn.execute("UPDATE ideas SET day = NULL, period = NULL WHERE trip = ? AND id = ?",
                                (trip, place)).rowcount:
                raise RequestError(404, "Idea not found. Reload the trip to see the latest changes.")
            conn.execute("DELETE FROM activity_states WHERE trip = ? AND activity = ?", (trip, "saved:" + place))
            return
        revision = data.get("revision")
        if type(revision) is not int or not 0 <= revision <= 2**53 - 1:
            raise RequestError(400, "Invalid idea. Reopen the form and try again.")
        if action == "delete-idea":
            result = conn.execute("DELETE FROM ideas WHERE trip = ? AND id = ? AND revision = ? AND day IS NULL",
                                  (trip, place, revision))
            if not result.rowcount and conn.execute("SELECT 1 FROM ideas WHERE trip = ? AND id = ?", (trip, place)).fetchone():
                raise RequestError(409, "This idea changed or was scheduled. Reload the trip and try again.")
            return

        def text(field, maximum, label):
            value = data.get(field)
            if not isinstance(value, str) or len(value.strip().encode("utf-16-le", errors="surrogatepass")) > maximum * 2:
                raise RequestError(400, f"{label} must be {maximum} characters or fewer.")
            if "\x00" in value:
                raise RequestError(400, f"{label} contains an invalid character.")
            return value.strip()

        title = text("title", 120, "Name")
        city = text("city", 80, "City or area")
        notes = text("notes", 500, "Notes")
        address = text("address", 240, "Address")
        url = text("url", 500, "Link")
        if not title:
            raise RequestError(400, "Enter a name for this idea.")
        if url:
            try:
                parsed = urlsplit(url)
                if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.password is not None:
                    raise ValueError
            except ValueError:
                raise RequestError(400, "Enter an HTTPS link or leave the link blank.") from None
        day = None
        period = None
        if "slot" in data:
            slot = data["slot"]
            if not isinstance(slot, dict):
                raise RequestError(400, "Choose a valid itinerary day and time of day.")
            day, period = slot.get("day"), slot.get("period")
            if (revision != 0 or not isinstance(day, str) or day not in {entry["date"] for entry in trip_data["days"]}
                    or not isinstance(period, str) or period not in PERIODS):
                raise RequestError(400, "Choose a valid itinerary day and time of day.")
        if revision == 0:
            result = conn.execute("INSERT OR IGNORE INTO ideas (trip, id, title, city, notes, address, url, day, period)"
                                  " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (trip, place, title, city, notes, address, url, day, period))
        else:
            result = conn.execute("UPDATE ideas SET title = ?, city = ?, notes = ?, address = ?, url = ?, revision = revision + 1"
                                  " WHERE trip = ? AND id = ? AND revision = ?",
                                  (title, city, notes, address, url, trip, place, revision))
        if not result.rowcount:
            current = conn.execute("SELECT revision, title, city, notes, address, url FROM ideas WHERE trip = ? AND id = ?",
                                   (trip, place)).fetchone()
            if not current or tuple(current) != (revision + 1, title, city, notes, address, url):
                raise RequestError(409, "This idea changed. Reload the trip before editing again.")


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
                if not 0 < size <= 16384:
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
