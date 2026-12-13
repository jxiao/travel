"""Validate private trip files or the fictional examples."""
import argparse
import json
import os
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

DEFAULT_DATA = Path(__file__).resolve().parents[1] / "var" / "trips"


def load(data, name):
    return json.loads((data / f"{name}.json").read_text())


def unique(items, field):
    values = [item[field] for item in items]
    assert len(set(values)) == len(values), f"Duplicate {field}: {values}"
    return set(values)


def validate_point(point):
    date.fromisoformat(point["date"])
    datetime.strptime(point["time"], "%H:%M")
    ZoneInfo(point["zone"])


def validate_trip(trip):
    assert date.fromisoformat(trip["start"]) <= date.fromisoformat(trip["end"])
    ZoneInfo(trip["timezone"])
    days = unique(trip["days"], "date")
    assert days and [day["date"] for day in trip["days"]] == sorted(days)
    for day in days:
        date.fromisoformat(day)
    ids = {name: unique(trip[name], "id") for name in (
        "activities", "bookings", "transport", "tasks", "places", "references"
    )}
    active = {item["id"] for item in trip["bookings"] if item["status"] == "Booked"}
    for day in trip["days"]:
        ZoneInfo(day.get("timezone", trip["timezone"]))
        assert all(traveler.strip() for traveler in day.get("training", {}))
        assert all(isinstance(notes, str) and notes.strip() for notes in day.get("training", {}).values())
        assert day.get("transport") is None or day["transport"] in ids["transport"]
        assert set(day.get("nearby", [])) <= ids["places"]
        for leg in day.get("legs", []):
            assert leg["to"] in ids["activities"]
            assert not leg.get("from") or leg["from"] in ids["activities"] | {"start"}
            assert not leg.get("mode") or leg["mode"] in {"transit", "walking", "driving"}
    for item in trip["activities"]:
        assert item["date"] in days
        assert not item.get("place") or item["place"] in ids["places"]
        assert item["period"] in {"Morning", "Afternoon", "Evening"}
        assert item["status"] in {"Booked", "Fixed event", "Planned", "Optional", "Needs booking", "Canceled"}
        if item["status"] == "Booked":
            assert item["booking"] in active and item["flexibility"] == "Fixed reservation"
        else:
            assert not item.get("booking") and item["flexibility"] != "Fixed reservation"
        if item.get("alternativeTo"):
            assert item["status"] == "Optional" and item["alternativeTo"] in ids["activities"]
            original = next(plan for plan in trip["activities"] if plan["id"] == item["alternativeTo"])
            assert original["date"] == item["date"] and original["id"] != item["id"]
        if item.get("time"):
            datetime.strptime(item["time"], "%H:%M")
        if "durationMinutes" in item:
            assert isinstance(item["durationMinutes"], int) and item["durationMinutes"] > 0
    for ref in trip["references"]:
        assert not ref.get("day") or ref["day"] in days
        assert not ref.get("place") or ref["place"] in ids["places"]
        if ref.get("verifiedOn"):
            date.fromisoformat(ref["verifiedOn"])
    for task in trip["tasks"]:
        assert task["status"] in {"Open", "Done", "Canceled"}
        assert set(task.get("dependsOn", [])) <= ids["tasks"] - {task["id"]}
        if task.get("deadline"):
            validate_point(task["deadline"])
    for item in trip["luggage"]:
        assert item["date"] in days
    for item in trip["bookings"] + trip["tasks"] + trip["references"]:
        if item.get("url"):
            parsed = urlparse(item["url"])
            assert parsed.scheme == "https" and parsed.hostname
    for place in trip["places"]:
        if "tabelog" not in place:
            continue
        listing = place["tabelog"]
        match = re.fullmatch(r"https://(?:www\.)?tabelog\.com/(?:en/)?[a-z]+/A\d{4}/A\d{6}/(\d{8})/?", listing["url"])
        assert match, "Use the exact HTTPS restaurant listing."
        if "snapshot" in listing:
            saved = listing["snapshot"]
            assert saved["listingId"] == match[1], "Score and restaurant listing must match."
            assert type(saved["score"]) in (int, float) and 1 <= saved["score"] <= 5
            assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", saved["checkedOn"])
            assert date.fromisoformat(saved["checkedOn"]) <= date.today()
    covered = set()
    for booking in trip["bookings"]:
        assert booking["status"] in {"Booked", "Canceled", "Failed"}
        for field in ("departure", "arrival", "cancelBy"):
            if booking.get(field):
                validate_point(booking[field])
        for field in ("checkIn", "checkOut"):
            if booking.get(field):
                datetime.strptime(booking[field], "%H:%M")
        for field in ("total", "payments", "taxes", "receipt"):
            values = booking.get(field, [])
            for amount in values if isinstance(values, list) else [values]:
                assert re.fullmatch("[A-Z]{3}", amount["currency"])
                assert type(amount["amount"]) in (int, float) and amount["amount"] >= 0
        if booking["kind"] == "Hotel" and booking["status"] == "Booked":
            night, checkout = map(date.fromisoformat, (booking["start"], booking["end"]))
            assert night < checkout
            while night < checkout:
                assert night not in covered, f"Overlapping hotels on {night}"
                covered.add(night)
                night += timedelta(days=1)
    if trip.get("lodging"):
        start, end = map(date.fromisoformat, (trip["lodging"]["start"], trip["lodging"]["end"]))
        expected = {start + timedelta(days=i) for i in range((end - start).days)}
        assert covered == expected, f"Lodging gaps: {expected - covered}; unplanned nights: {covered - expected}"
    print(f'{trip["name"]}: {len(days)} itinerary days, {len(covered)} booked hotel nights')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path(os.environ.get("TRAVEL_DATA_DIR", DEFAULT_DATA)))
    args = parser.parse_args()
    catalog = load(args.data_dir, "trips")
    ids = unique(catalog["trips"], "id")
    assert catalog["default"] in ids
    for entry in catalog["trips"]:
        assert re.fullmatch("[a-z0-9-]+", entry["id"])
        trip = load(args.data_dir, entry["id"])
        assert (trip["id"], trip["name"]) == (entry["id"], entry["name"])
        validate_trip(trip)


if __name__ == "__main__":
    main()
