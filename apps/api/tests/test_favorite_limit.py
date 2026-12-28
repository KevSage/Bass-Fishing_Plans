"""Saved-water limit: open during beta (FREE_MODE), one water for free accounts otherwise."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

ME = "free.angler@example.com"


class FavoriteLimitTests(unittest.TestCase):
    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("DATABASE_URL", "FREE_MODE")}
        os.environ["DATABASE_URL"] = ""
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import user_lakes
        self.ul = user_lakes
        self._orig = user_lakes.UserLakeStore._sqlite_path
        user_lakes.UserLakeStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "f.sqlite3")
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "ul"):
            self.ul.UserLakeStore._sqlite_path = self._orig
            self.tmp.cleanup()
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def add(self, lake_id):
        return self.client.post("/mobile-auth/add-favorite", json={
            "email": ME, "user_id": "u", "lake_id": lake_id, "lake_type": "usgs"}).json()

    def test_beta_saves_freely(self):
        os.environ["FREE_MODE"] = "true"
        self.assertTrue(self.add("00320229")["success"])
        self.assertTrue(self.add("00336603")["success"])

    def test_free_account_limit_outside_beta(self):
        os.environ["FREE_MODE"] = "false"
        self.assertTrue(self.add("00320229")["success"])
        r = self.add("00336603")
        self.assertFalse(r["success"])
        self.assertIn("Upgrade", r["error"])


if __name__ == "__main__":
    unittest.main()
