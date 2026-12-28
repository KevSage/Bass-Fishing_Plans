"""Catch saves are idempotent by client_id (services/catches.py create_or_get)."""

import os
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

ME, OTHER = "me@example.com", "other@example.com"
GA = (33.66, -83.60)


class IdempotencyTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches
        self.mod = catches
        self._orig_path = catches.CatchStore._sqlite_path
        catches.CatchStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "c.sqlite3")
        self.store = catches.CatchStore()

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig_path
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def save(self, client_id=None, email=ME, time="07:10", weight=3.1):
        return self.store.create_or_get(email, "2026-12-20", "largemouth", *GA, time=time, weight=weight,
                                        client_id=client_id)

    def count(self, email=ME):
        return len(self.store.list_by_user(email, limit=100))

    def test_retry_returns_the_first_row(self):
        a, created_a = self.save("cid_retry_0001")
        b, created_b = self.save("cid_retry_0001")
        self.assertEqual((a, created_a, created_b), (b, True, False))
        self.assertEqual(self.count(), 1)
        self.assertEqual(self.store.get(a, ME).client_id, "cid_retry_0001")

    def test_two_fish_same_minute_same_spot_are_both_kept(self):
        self.save("cid_fish_000001")
        self.save("cid_fish_000002")
        self.assertEqual(self.count(), 2)

    def test_old_clients_keep_the_heuristic(self):
        self.save(None)
        _, created = self.save(None)
        self.assertFalse(created)
        self.assertEqual(self.count(), 1)

    def test_client_ids_are_per_account(self):
        self.save("cid_shared_00001", email=ME)
        _, created = self.save("cid_shared_00001", email=OTHER)
        self.assertTrue(created)
        self.assertEqual((self.count(ME), self.count(OTHER)), (1, 1))

    def test_bad_client_id_is_ignored_not_fatal(self):
        _, created = self.save("x")  # too short: falls back to the heuristic
        self.assertTrue(created)
        self.assertIsNone(self.store.list_by_user(ME, limit=1)[0].client_id)

    def test_concurrent_saves_make_one_row(self):
        results = []
        def go():
            results.append(self.save("cid_race_000001"))
        threads = [threading.Thread(target=go) for _ in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len({r[0] for r in results}), 1)
        self.assertEqual(sum(1 for r in results if r[1]), 1)
        self.assertEqual(self.count(), 1)

    def test_legacy_create_still_returns_an_id(self):
        cid = self.store.create(ME, "2026-12-21", "spotted", *GA, client_id="cid_legacy_0001")
        self.assertTrue(cid.startswith("catch_"))


class EndpointTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches
        self.mod = catches
        self._orig_path = catches.CatchStore._sqlite_path
        catches.CatchStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "c.sqlite3")
        from app.routes import mobile_auth
        self.ma = mobile_auth
        self._orig_fill = mobile_auth.schedule_fill
        self.fills = []
        mobile_auth.schedule_fill = lambda bt, cid, email: self.fills.append(cid)
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "mod"):
            self.mod.CatchStore._sqlite_path = self._orig_path
            self.ma.schedule_fill = self._orig_fill
            self.tmp.cleanup()

    def test_mobile_retry_is_flagged_and_fills_weather_once(self):
        body = {"email": ME, "user_id": "user_1", "date": "2026-12-20", "time": "07:10", "species": "largemouth",
                "lat": GA[0], "lng": GA[1], "client_id": "cid_endpoint_01"}
        r1 = self.client.post("/mobile-auth/create-catch", json=body).json()
        r2 = self.client.post("/mobile-auth/create-catch", json=body).json()
        self.assertTrue(r1["success"] and r2["success"])
        self.assertEqual(r1["catch_id"], r2["catch_id"])
        self.assertTrue(r2.get("duplicate"))
        self.assertEqual(len(self.fills), 1)


if __name__ == "__main__":
    unittest.main()
