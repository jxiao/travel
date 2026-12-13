import tempfile
import unittest
from pathlib import Path

from serve import ROOT, RequestError, Store, find_trip


class SharedPlanTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "travel.sqlite3"
        self.store = Store(self.path)
        self.trip = find_trip(ROOT / "examples" / "trips", "sample")

    def test_shared_additions_and_moves(self):
        addition = {"action": "add", "place": "sample-garden", "day": "2090-06-03", "period": "Morning"}
        self.store.change(self.trip, addition)
        with self.assertRaisesRegex(RequestError, "already on the itinerary"):
            self.store.change(self.trip, addition)
        self.store.change(self.trip, {
            "action": "move", "activity": "saved:sample-garden", "day": "2090-06-04", "period": "Afternoon",
        })
        self.store.change(self.trip, {"action": "visit", "place": "sample-garden", "visited": True})
        saved = Store(self.path).read("sample")
        self.assertEqual(saved["additions"], [{"place": "sample-garden", "day": "2090-06-04", "period": "Afternoon"}])
        self.assertEqual(saved["visited"], ["sample-garden"])

    def test_moved_timed_stop_can_be_optional(self):
        stop = next(a for a in self.trip["activities"] if a["id"] == "sample-market-stop")
        stop["time"] = "14:00"
        preference = dict(action="activity-preference", activity=stop["id"], preference="optional", enabled=True)
        with self.assertRaises(RequestError):
            self.store.change(self.trip, preference)
        self.store.change(self.trip, dict(action="move", activity=stop["id"], day="2090-06-04", period="Evening"))
        result = self.store.change(self.trip, preference)
        self.assertTrue(result["activityPreferences"][0]["optional"])

    def test_fixed_plan_cannot_be_moved(self):
        with self.assertRaisesRegex(RequestError, "Fixed reservations"):
            self.store.change(self.trip, {
                "action": "move", "activity": "sample-arrival", "day": "2090-06-03", "period": "Evening",
            })
        self.assertEqual(self.store.read("sample")["moves"], [])

    def test_fixed_public_event_rejects_move_and_status_changes(self):
        day = self.trip["days"][0]["date"]
        self.trip["activities"].append({
            "id": "sample-event", "date": day, "period": "Morning",
            "title": "Public event", "status": "Fixed event", "flexibility": "Event schedule",
        })
        for edit in (
            {"action": "move", "day": day, "period": "Afternoon"},
            {"action": "activity-state", "state": "skipped"},
            {"action": "activity-preference", "preference": "optional", "enabled": True},
        ):
            with self.assertRaises(RequestError) as rejected:
                self.store.change(self.trip, {**edit, "activity": "sample-event"})
            self.assertEqual(rejected.exception.status, 409)

    def test_training_and_skipped_status_persist(self):
        entry = self.trip["days"][0]
        entry["training"] = {"Traveler": "Easy run before breakfast"}
        day = entry["date"]
        self.store.change(self.trip, {
            "action": "training", "day": day, "traveler": "Traveler", "notes": "Rest morning",
        })
        slot = {"day": day, "period": "Afternoon"}
        self.store.change(self.trip, {"action": "add", "place": "sample-garden", **slot})
        self.store.change(self.trip, {"action": "activity-state", "activity": "saved:sample-garden", "state": "skipped"})
        shared = Store(self.path).read("sample")
        self.assertEqual(shared["training"], [{"day": day, "traveler": "Traveler", "notes": "Rest morning"}])
        self.assertEqual(shared["activityStates"], [{"activity": "saved:sample-garden", "state": "skipped"}])
        cleared = self.store.change(self.trip, {"action": "unschedule", "place": "sample-garden"})
        self.assertEqual(cleared["activityStates"], [])

    def test_existing_scheduled_place_cannot_be_added_again(self):
        with self.assertRaisesRegex(RequestError, "already on the itinerary"):
            self.store.change(self.trip, {
                "action": "add", "place": "sample-market", "day": "2090-06-04", "period": "Afternoon",
            })

    def test_idea_lifecycle_and_conflicting_edits(self):
        idea_id = "idea:15dde702-c24f-493d-894f-12058d656414"
        idea = {"action": "save-idea", "place": idea_id, "revision": 0, "title": "A café", "city": "",
                "notes": "If there is time", "address": "Example Lane", "url": "https://example.org"}
        initial = self.store.change(self.trip, idea)
        self.assertEqual(self.store.change(self.trip, idea), initial)
        self.assertEqual(initial["additions"], [])
        self.assertEqual(Store(self.path).read("sample")["ideas"][0]["title"], "A café")

        update = {**idea, "revision": 1, "title": "A different café"}
        final = self.store.change(self.trip, update)
        self.assertEqual(self.store.change(self.trip, update), final)
        with self.assertRaisesRegex(RequestError, "This idea changed"):
            self.store.change(self.trip, {**update, "title": "An old edit"})

        self.store.change(self.trip, {"action": "add", "place": idea_id, "day": "2090-06-03", "period": "Morning"})
        with self.assertRaisesRegex(RequestError, "changed or was scheduled"):
            self.store.change(self.trip, {"action": "delete-idea", "place": idea_id, "revision": 2})
        self.store.change(self.trip, {"action": "move", "activity": "saved:" + idea_id,
                                      "day": "2090-06-04", "period": "Afternoon"})
        visited = self.store.change(self.trip, {"action": "visit", "place": idea_id, "visited": True})
        self.assertEqual(visited["additions"], [{"place": idea_id, "day": "2090-06-04", "period": "Afternoon"}])
        self.assertEqual(visited["visited"], [idea_id])

        unscheduled = self.store.change(self.trip, {"action": "unschedule", "place": idea_id})
        self.assertEqual(unscheduled["additions"], [])
        self.assertEqual(unscheduled["ideas"], final["ideas"])
        deleted = self.store.change(self.trip, {"action": "delete-idea", "place": idea_id, "revision": 2})
        self.assertEqual(deleted["ideas"], [])
        self.assertEqual(deleted["visited"], [])

    def test_create_stop_and_schedule_it_atomically(self):
        place = "idea:608458eb-5a3c-452b-a4d2-2b0dac10db13"
        draft = {"action": "save-idea", "place": place, "revision": 0, "title": "Coffee after lunch",
                 "city": "", "notes": "", "address": "", "url": ""}
        with self.assertRaisesRegex(RequestError, "valid itinerary day"):
            self.store.change(self.trip, {**draft, "slot": {"day": "2100-06-03", "period": "Afternoon"}})
        self.assertEqual(self.store.read("sample")["ideas"], [])
        slot = {"day": "2090-06-03", "period": "Afternoon"}
        scheduled = self.store.change(self.trip, {**draft, "slot": slot})
        self.assertEqual(scheduled["additions"], [{"place": place, **slot}])
        self.assertEqual(self.store.change(self.trip, {**draft, "slot": slot}), scheduled)


if __name__ == "__main__":
    unittest.main()
