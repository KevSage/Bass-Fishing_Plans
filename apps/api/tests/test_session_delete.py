"""End and delete a trip: its times, track and events go; catches and other people's trips stay."""

import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import fishing_sessions as fs  # noqa: E402
from app.services import trips as tr  # noqa: E402

ME, OTHER = "me@example.com", "other@example.com"
ROW = {"lake_type": "known", "lake_name": "Fox Lake", "started_at": "2027-01-01T12:00:00.000Z", "status": "active"}
EVENT = [{"id": "e1", "type": "start", "ts": "2027-01-01T12:00:00.000Z"}]


class DeleteTrip(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        # The store keeps its file beside the app: point it at a folder of our own
        here = os.path.join(self.tmp.name, "app", "services", "fishing_sessions.py")
        with mock.patch.object(fs, "__file__", here):
            self.store = fs.SessionStore()
        self.assertTrue(self.store._path.startswith(os.path.realpath(self.tmp.name)) or self.store._path.startswith(self.tmp.name))

    def test_removes_the_trip_and_its_events(self):
        self.store.upsert(ME, "trip-0001", ROW)
        self.store.add_events(ME, "trip-0001", EVENT)
        self.assertTrue(self.store.delete(ME, "trip-0001"))
        self.assertIsNone(self.store.get("trip-0001"))
        self.assertEqual(self.store.events("trip-0001"), [])

    def test_repeating_it_or_one_never_uploaded_is_fine(self):
        self.assertFalse(self.store.delete(ME, "trip-0002"))

    def test_never_someone_elses(self):
        self.store.upsert(OTHER, "trip-0003", ROW)
        with self.assertRaises(PermissionError):
            self.store.delete(ME, "trip-0003")
        self.assertIsNotNone(self.store.get("trip-0003"))

    def test_its_catches_stay_grouped_by_day(self):
        fish = {"id": "c", "date": "2027-01-01", "time": "08:00", "lake_key": "cat:fox-lake-ga", "lake_name": "Fox Lake",
                "session_id": "trip-0001", "weight": 2.5, "length": None, "lure": "jig", "photo_url": None, "lat": 33.4, "lng": -83.7,
                "species": "largemouth"}
        t = tr.build_trips([fish], [])
        self.assertEqual([(x["catch_count"], x["session_id"]) for x in t], [(1, None)])


if __name__ == "__main__":
    unittest.main()
