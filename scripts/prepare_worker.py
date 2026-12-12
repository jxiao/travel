"""Prepare private D1 seed data or generate two strong sign-in passcodes."""
import argparse
import hashlib
import json
import os
import re
import secrets
import sqlite3
from pathlib import Path

from validate import DEFAULT_DATA, load, validate_trip

PRIVATE = Path("var/cloudflare")


def write_private(path, contents):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        stream.write(contents)


def sql(value):
    return "'" + value.replace("'", "''") + "'"


def as_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def seed(args):
    catalog = load(args.data_dir, "trips")
    trips = {}
    for entry in catalog["trips"]:
        trip_id = entry["id"]
        if not re.fullmatch(r"[a-z0-9-]+", trip_id) or trip_id in trips:
            raise ValueError("Invalid or duplicate trip ID in the catalog.")
        trip = load(args.data_dir, trip_id)
        if (trip["id"], trip["name"]) != (trip_id, entry["name"]):
            raise ValueError("Trip catalog and document disagree.")
        validate_trip(trip)
        trips[trip_id] = trip
    if catalog["default"] not in trips:
        raise ValueError("The default trip must be in the catalog.")

    if args.d1_query:
        if args.edits:
            raise ValueError("Use the bound query for one trip seed. Export edits separately.")
        if args.d1_query not in trips:
            raise ValueError("The trip ID for the bound query must be in the catalog.")
        trip = trips[args.d1_query]
        request = {
            "sql": "INSERT INTO trip_seeds (id, document) VALUES (?, ?) "
                   "ON CONFLICT(id) DO UPDATE SET document = excluded.document",
            "params": [trip["id"], as_json(trip)],
        }
        write_private(args.out or PRIVATE / "seed-request.json", as_json(request) + "\n")
        return

    statements = []
    for trip_id, trip in trips.items():
        statements.append(
            f"INSERT INTO trip_seeds (id, document) VALUES ({sql(trip_id)}, {sql(as_json(trip))}) "
            "ON CONFLICT(id) DO UPDATE SET document = excluded.document;"
        )
    statements.append(
        f"INSERT INTO trip_catalog (id, document) VALUES (1, {sql(as_json(catalog))}) "
        "ON CONFLICT(id) DO UPDATE SET document = excluded.document;"
    )

    if args.edits:
        tables = {
            "moves": ("trip", "activity", "day", "period"),
            "additions": ("trip", "place", "day", "period"),
            "visited": ("trip", "place"),
        }
        with sqlite3.connect(args.edits.resolve().as_uri() + "?mode=ro", uri=True) as database:
            if database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ideas'").fetchone():
                tables["ideas"] = ("trip", "id", "title", "city", "notes", "address", "url", "revision", "day", "period", "visited")
            if database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_states'").fetchone():
                tables["task_states"] = ("trip", "task", "done")
            if database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'activity_preferences'").fetchone():
                tables["activity_preferences"] = ("trip", "activity", "optional", "priority")
            if database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'activity_states'").fetchone():
                tables["activity_states"] = ("trip", "activity", "state")
            if database.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'training_windows'").fetchone():
                tables["training_windows"] = ("trip", "day", "traveler", "notes")
            for table, columns in tables.items():
                fields = ", ".join(columns)
                for row in database.execute(f"SELECT {fields} FROM {table}"):
                    if row[0] not in trips:
                        raise ValueError("The SQLite backup contains edits for a trip missing from the import.")
                    values = ", ".join("NULL" if value is None else str(value) if type(value) is int else sql(value) for value in row)
                    statements.append(f"INSERT OR IGNORE INTO {table} ({fields}) VALUES ({values});")

    if any(len(statement.encode("utf-8")) >= 100_000 for statement in statements):
        raise ValueError("A trip document is too large for a D1 SQL statement. Use --d1-query TRIP_ID.")
    output = args.out or PRIVATE / "seed.sql"
    write_private(output, "\n".join(statements) + "\n")
    print(f"Private seed SQL saved to {output}.")


def accounts(args):
    users = [args.first, args.second]
    if len(set(users)) != 2 or any(not re.fullmatch(r"[a-zA-Z0-9._-]{1,40}", name) for name in users):
        raise ValueError("Choose two different usernames using letters, numbers, dots, underscores, or hyphens.")
    auth_path = args.directory / "accounts.json"
    login_path = args.directory / "logins.json"
    if auth_path.exists() or login_path.exists():
        raise FileExistsError("Credential files already exist. Use a new private directory to rotate both accounts.")
    credentials = [{"username": user, "password": secrets.token_urlsafe(24)} for user in users]
    hashes = [
        {"username": entry["username"], "digest": hashlib.sha256(entry["password"].encode()).hexdigest()}
        for entry in credentials
    ]
    write_private(login_path, json.dumps(credentials, indent=2) + "\n")
    write_private(auth_path, as_json(hashes) + "\n")
    print(f"Saved private login and Worker secret files in {args.directory}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    seed_command = commands.add_parser("seed")
    seed_command.add_argument("--data-dir", type=Path, default=DEFAULT_DATA)
    seed_command.add_argument("--edits", type=Path, help="Optional read-only backup from the Python service")
    seed_command.add_argument("--out", type=Path)
    seed_command.add_argument("--d1-query", metavar="TRIP_ID", help="Write a private bound D1 REST query for one trip seed")
    seed_command.set_defaults(run=seed)
    account_command = commands.add_parser("accounts")
    account_command.add_argument("first")
    account_command.add_argument("second")
    account_command.add_argument("--directory", type=Path, default=PRIVATE)
    account_command.set_defaults(run=accounts)
    args = parser.parse_args()
    try:
        args.run(args)
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
