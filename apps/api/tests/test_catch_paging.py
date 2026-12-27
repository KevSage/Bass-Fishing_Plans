"""Catch list paging: complete history, stable order, true totals."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


class PagingTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches as catches_mod
        self.mod = catches_mod
        self._orig = catches_mod.CatchStore._sqlite_path
        catches_mod.CatchStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "c.sqlite3")
        self.store = catches_mod.CatchStore()
        # 25 catches on the SAME date (ties on date and, within a second, created_at).
        self.ids = [self.store.create("a@x.com", "2026-06-01", "largemouth", 33.6 + i * 0.001, -83.6,
                                      time=f"{8 + i // 4:02d}:{(i % 4) * 15:02d}", lake_type="custom",
                                      lake_id="custom_a" if i % 2 else "custom_b", lake_name="Pond")
                    for i in range(25)]
        self.store.create("b@x.com", "2026-06-01", "largemouth", 30.0, -85.0, time="09:00")

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_pages_cover_every_catch_once(self):
        seen, offset = [], 0
        while True:
            page = self.store.page("a@x.com", 7, offset)
            self.assertEqual(page["total"], 25)
            seen += [c.id for c in page["catches"]]
            if not page["has_more"]:
                self.assertIsNone(page["next_offset"])
                break
            offset = page["next_offset"]
        self.assertEqual(len(seen), 25)
        self.assertEqual(set(seen), set(self.ids))

    def test_limit_is_clamped(self):
        self.assertEqual(self.store.page("a@x.com", 0, 0)["limit"], 1)
        self.assertEqual(self.store.page("a@x.com", 50_000, 0)["limit"], self.mod.CatchStore.MAX_PAGE)

    def test_filter_by_lake_key(self):
        page = self.store.page("a@x.com", 100, 0, lake_key="custom:custom_a")
        self.assertEqual(page["total"], 12)
        self.assertTrue(all(c.lake_key == "custom:custom_a" for c in page["catches"]))

    def test_other_accounts_never_included(self):
        self.assertEqual(self.store.page("b@x.com", 100, 0)["total"], 1)


if __name__ == "__main__":
    unittest.main()
