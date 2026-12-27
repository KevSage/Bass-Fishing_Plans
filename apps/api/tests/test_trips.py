"""Trips (services/trips.py): grouping, honest totals, sessions."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import trips as tr  # noqa: E402

GA = (33.66, -83.60)


def c(cid, date, time, lake="cat:hard-labor-ga", name="Hard Labor Creek Reservoir", weight=None, length=None,
      session=None, lure="paddle tail swimbait", photo=None, pos=GA):
    return {"id": cid, "date": date, "time": time, "lake_key": lake, "lake_name": name, "weight": weight,
            "length": length, "session_id": session, "lure": lure, "photo_url": photo, "lat": pos[0],
            "lng": pos[1], "species": "largemouth"}


class GroupingTests(unittest.TestCase):
    def test_outing_past_midnight_is_one_trip_on_its_first_day(self):
        t = tr.build_trips([c("a", "2026-06-20", "22:30"), c("b", "2026-06-21", "00:40")])
        self.assertEqual(len(t), 1)
        self.assertEqual((t[0]["date"], t[0]["catch_count"]), ("2026-06-20", 2))

    def test_two_lakes_same_day_are_two_trips(self):
        t = tr.build_trips([c("a", "2026-06-20", "07:00"),
                            c("b", "2026-06-20", "09:00", lake="cat:fox-lake-ga", name="Fox Lake")])
        self.assertEqual(sorted(x["lake_name"] for x in t), ["Fox Lake", "Hard Labor Creek Reservoir"])

    def test_long_gap_splits_the_day(self):
        t = tr.build_trips([c("a", "2026-06-20", "06:00"), c("b", "2026-06-20", "06:30"),
                            c("c", "2026-06-20", "19:00")])
        self.assertEqual([x["catch_count"] for x in t], [1, 2])  # newest first

    def test_untimed_catch_joins_that_days_trip(self):
        t = tr.build_trips([c("a", "2026-06-20", "06:00"), c("b", "2026-06-20", None)])
        self.assertEqual(len(t), 1)
        self.assertEqual(t[0]["catch_count"], 2)

    def test_unkeyed_catches_fall_back_to_name_then_position(self):
        self.assertEqual(tr.water_key({"lake_key": None, "lake_name": "Pond X", "lat": 1, "lng": 1}), "name:pond x")
        self.assertTrue(tr.water_key({"lake_key": None, "lake_name": "Unknown Water", "lat": 33.6, "lng": -83.6})
                        .startswith("near:"))


class SummaryTests(unittest.TestCase):
    def test_totals_cover_weighed_fish_only(self):
        t = tr.build_trips([c("a", "2026-06-20", "06:00", weight=2.0, length=15, photo="p1"),
                            c("b", "2026-06-20", "06:10", weight=4.5, photo="p2"),
                            c("c", "2026-06-20", "06:20")])[0]
        self.assertEqual((t["catch_count"], t["weighed_count"], t["total_weight_lb"]), (3, 2, 6.5))
        self.assertEqual(t["biggest"]["catch_id"], "b")
        self.assertEqual(t["cover_photo_url"], "p2")
        self.assertEqual(t["longest"]["catch_id"], "a")

    def test_best_five_by_weight(self):
        cs = [c(f"x{i}", "2026-06-20", f"06:{i:02d}", weight=w) for i, w in enumerate([1, 5, 2, 4, 3, 6, 0.5])]
        t = tr.build_trips(cs)[0]
        self.assertEqual([x["weight"] for x in t["top_by_weight"]], [6, 5, 4, 3, 2])
        self.assertEqual(t["best5_weight_lb"], 20)

    def test_no_effort_claims_for_inferred_trips(self):
        t = tr.build_trips([c("a", "2026-06-20", "06:00")])[0]
        self.assertEqual(t["kind"], "inferred")
        self.assertIsNone(t["recorded_s"])
        self.assertIsNone(t["start_local"])


class SessionTests(unittest.TestCase):
    def test_session_is_a_trip_in_local_time_and_skunks_count(self):
        sessions = [
            {"id": "S1", "started_at": "2026-12-21T01:30:00Z", "lake_key": "cat:hard-labor-ga",
             "lake_name": "Hard Labor Creek Reservoir", "recorded_s": 5000, "distance_m": 3200,
             "track": [{"lat": GA[0], "lng": GA[1]}]},
            {"id": "S2", "started_at": "2026-12-22T13:00:00Z", "lake_name": "Fox Lake",
             "track": [{"lat": 33.9, "lng": -83.4}]},
        ]
        catches = [c("a", "2026-12-20", "20:45", session="S1", weight=3.0),
                   c("b", "2026-12-20", "21:10", session="S1"),
                   c("z", "2026-12-20", "21:30")]  # same lake, not in the session
        t = {x["id"]: x for x in tr.build_trips(catches, sessions)}
        s1 = t["s_S1"]
        self.assertEqual((s1["date"], s1["start_local"]), ("2026-12-20", "2026-12-20T20:30"))  # EST
        self.assertEqual((s1["catch_count"], s1["recorded_s"]), (2, 5000))
        self.assertEqual(t["s_S2"]["catch_count"], 0)  # a recorded outing with no catches
        self.assertEqual(sum(1 for x in t.values() if x["kind"] == "inferred"), 1)


class BestDaysTests(unittest.TestCase):
    def test_by_count_and_by_weight(self):
        cs = [c("a", "2026-06-20", "06:00", weight=1), c("b", "2026-06-20", "06:10", weight=1),
              c("c", "2026-06-20", "06:20", weight=1),
              c("d", "2026-07-04", "06:00", weight=6)]
        bd = tr.best_days(tr.build_trips(cs))
        self.assertEqual(bd["most_catches"][0]["date"], "2026-06-20")
        self.assertEqual(bd["total_weighed"][0]["date"], "2026-07-04")


class EndpointTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self._orig = tr.trips_for
        sample = tr.build_trips([c("a", "2025-06-20", "06:00"), c("b", "2026-06-20", "06:00", lake="cat:fox")])
        tr.trips_for = lambda email: sample
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "_orig"):
            tr.trips_for = self._orig

    def test_list_filters_and_unknown_trip(self):
        r = self.client.get("/mobile-auth/trips", params={"email": "a@x.com", "year": 2026})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["total"], 1)
        r = self.client.get("/mobile-auth/trips", params={"email": "a@x.com", "lake_key": "cat:fox"})
        self.assertEqual(r.json()["trips"][0]["lake_key"], "cat:fox")
        self.assertEqual(self.client.get("/mobile-auth/trips/t_nope", params={"email": "a@x.com"}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
