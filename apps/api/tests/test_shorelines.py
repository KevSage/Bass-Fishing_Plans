"""Official shorelines: fetch on a miss (services/official_water.py), My Waters warm-up, admin backfill."""

import asyncio
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import my_waters, official_water  # noqa: E402


class ShorelineTests(unittest.TestCase):
    def test_only_linked_waters_without_an_official_outline_are_fetched(self):
        waters = [{"gnis_id": "1", "outline_source": "official"}, {"gnis_id": "2", "outline_source": "catalog"},
                  {"gnis_id": None, "outline_source": "custom"}, {"gnis_id": "3", "outline_source": None}]
        self.assertEqual(my_waters.shorelines_to_fetch(waters), ["2", "3"])

    def test_warm_never_raises_and_counts(self):
        orig = official_water.ensure_pieces
        calls = []

        async def fake(g, timeout=15.0):
            calls.append(g)
            if g == "bad":
                raise RuntimeError("usgs down")
            return [{"rings": [[(0, 0)]]}] if g != "none" else []
        official_water.ensure_pieces = fake
        try:
            out = asyncio.run(official_water.warm(["a", "a", "bad", "none", "b"], limit=10))
        finally:
            official_water.ensure_pieces = orig
        self.assertEqual(calls, ["a", "bad", "none", "b"])          # de-duplicated
        self.assertEqual(out, {"fetched": 2, "failed": 2})

    def test_unknown_lake_has_nothing_to_fetch(self):
        orig = official_water._lake
        official_water._lake = lambda g: None
        try:
            self.assertEqual(asyncio.run(official_water.ensure_pieces("999")), [])
            self.assertEqual(official_water.cached_pieces("999"), [])
        finally:
            official_water._lake = orig


class SimplifyTests(unittest.TestCase):
    def test_keeps_a_narrow_arm_that_striding_would_cut(self):
        import math
        # circle with one long thin arm (a creek): striding every Nth point loses the arm tip
        ring = [(math.cos(t / 400 * 2 * math.pi), math.sin(t / 400 * 2 * math.pi)) for t in range(400)]
        ring[100:100] = [(1.0 + i * 0.05, 0.0005 * (i % 2)) for i in range(1, 40)]
        ring.append(ring[0])                                      # shorelines are closed loops
        out = my_waters.simplify_shape(ring, 60)
        self.assertLessEqual(len(out), 60)
        self.assertGreater(len(out), 20)                          # never collapses to a line
        self.assertGreater(max(x for x, _ in out), 2.9)          # arm tip (x≈2.95) survives


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.client = TestClient(main.app)
        self.warmed = []
        self._orig_warm = official_water.warm

        async def fake_warm(ids, limit=10):
            self.warmed.append(list(ids))
            return {"fetched": len(list(ids)), "failed": 0}
        official_water.warm = fake_warm

    def tearDown(self):
        if hasattr(self, "_orig_warm"):
            official_water.warm = self._orig_warm
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_my_waters_schedules_missing_shorelines(self):
        orig = my_waters.list_waters
        my_waters.list_waters = lambda email: {"home": None, "total": 2, "waters": [
            {"name": "A", "gnis_id": "111", "outline_source": "catalog"}, {"name": "B", "gnis_id": "222", "outline_source": "official"}]}
        try:
            r = self.client.get("/mobile-auth/my-waters", params={"email": "a@example.com"})
        finally:
            my_waters.list_waters = orig
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.warmed, [["111"]])                   # background task ran after the response

    def test_admin_backfill(self):
        from app.routes import admin, lakes
        orig_pw = admin.ADMIN_PASSWORD
        admin.ADMIN_PASSWORD = "test-pw"      # read at import time
        orig_known, orig_cached = lakes.get_known_lakes, official_water.cached_pieces
        lakes.get_known_lakes = lambda: [{"name": "A", "usgs_gnis_id": "1"}, {"name": "B", "usgs_gnis_id": "2"},
                                         {"name": "C"}]
        official_water.cached_pieces = lambda g: [{"x": 1}] if g == "1" else []
        try:
            r = self.client.post("/admin/cache-shorelines", json={"limit": 5}, headers={"X-Admin-Password": "test-pw"})
        finally:
            lakes.get_known_lakes, official_water.cached_pieces = orig_known, orig_cached
            admin.ADMIN_PASSWORD = orig_pw
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["linked"], 2)
        self.assertEqual(r.json()["already_cached"], 1)
        self.assertEqual(self.warmed, [["2"]])


if __name__ == "__main__":
    unittest.main()
