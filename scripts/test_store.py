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

    def test_fixed_plan_cannot_be_moved(self):
        with self.assertRaisesRegex(RequestError, "Fixed reservations"):
            self.store.change(self.trip, {
                "action": "move", "activity": "sample-arrival", "day": "2090-06-03", "period": "Evening",
            })
        self.assertEqual(self.store.read("sample")["moves"], [])

    def test_existing_scheduled_place_cannot_be_added_again(self):
        with self.assertRaisesRegex(RequestError, "already on the itinerary"):
            self.store.change(self.trip, {
                "action": "add", "place": "sample-market", "day": "2090-06-04", "period": "Afternoon",
            })


if __name__ == "__main__":
    unittest.main()
