"""POST /admin/delete-custom-lake: dry run by default, refuses while anything points to it."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class AdminDeleteCustomLakeTests(unittest.TestCase):
    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("DATABASE_URL", "ADMIN_PASSWORD")}
        os.environ["DATABASE_URL"] = ""
        os.environ["ADMIN_PASSWORD"] = "pw"
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import custom_lakes, catches, user_lakes, waypoints
        self.mods = [(custom_lakes.CustomLakeStore, "_sqlite_path", "u.sqlite3"), (catches.CatchStore, "_sqlite_path", "c.sqlite3")]
        self.orig = []
        for cls, attr, name in self.mods:
            self.orig.append((cls, attr, getattr(cls, attr)))
            setattr(cls, attr, (lambda n: (lambda _self: os.path.join(self.tmp.name, n)))(name))
        from app.routes import admin
        self.admin, self._pw = admin, admin.ADMIN_PASSWORD
        admin.ADMIN_PASSWORD = "pw"      # read once at import: set it directly, as the other admin tests do
        self.store = custom_lakes.CustomLakeStore()
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "admin"):
            self.admin.ADMIN_PASSWORD = self._pw
        for cls, attr, fn in getattr(self, "orig", []):
            setattr(cls, attr, fn)
        if hasattr(self, "tmp"):
            self.tmp.cleanup()
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def post(self, **kw):
        return self.client.post("/admin/delete-custom-lake", headers={"X-Admin-Password": "pw"}, json=kw)

    def test_dry_run_then_delete_an_unused_drawn_lake(self):
        lake = self.store.create("a@x.com", "Dup Lake", 33.6, -84.1)
        lake_id = lake if isinstance(lake, str) else lake.id
        r = self.post(email="a@x.com", lake_id=lake_id).json()
        self.assertTrue(r.get("would_delete"), r)
        self.assertTrue(r["dry_run"])
        self.assertIsNotNone(self.store.get(lake_id, "a@x.com"))
        r = self.post(email="a@x.com", lake_id=lake_id, dry_run=False).json()
        self.assertTrue(r["deleted"])
        self.assertIsNone(self.store.get(lake_id, "a@x.com"))

    def test_refuses_while_a_catch_points_to_it_and_needs_the_password(self):
        from app.services.catches import CatchStore
        lake = self.store.create("a@x.com", "Used Lake", 33.6, -84.1)
        lake_id = lake if isinstance(lake, str) else lake.id
        CatchStore().create("a@x.com", "2026-12-20", "largemouth", 33.6, -84.1, time="09:00",
                            lake_type="custom", lake_id=lake_id, lake_name="Used Lake")
        r = self.post(email="a@x.com", lake_id=lake_id, dry_run=False).json()
        self.assertFalse(r["would_delete"])
        self.assertEqual(r["blockers"]["catches"], 1)
        self.assertIsNotNone(self.store.get(lake_id, "a@x.com"))
        self.assertEqual(self.client.post("/admin/delete-custom-lake", headers={"X-Admin-Password": "no"},
                                          json={"email": "a@x.com", "lake_id": lake_id}).status_code, 401)


if __name__ == "__main__":
    unittest.main()
