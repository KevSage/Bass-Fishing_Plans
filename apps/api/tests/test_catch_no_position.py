"""Catches can be saved without a position (Dec 28 2026): lat/lng NULL and
location_source "none", never 0,0 or a lake's center."""

import os
import sqlite3
import sys
import tempfile
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

ME = "me@example.com"


class NoPositionTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches
        self.mod = catches
        self.path = os.path.join(self.tmp.name, "c.sqlite3")
        self._orig_path = catches.CatchStore._sqlite_path
        catches.CatchStore._sqlite_path = lambda _self: self.path

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig_path
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def save(self, store, lat, lng, source=None, cid=None, time="07:10"):
        return store.create_or_get(ME, "2026-12-20", "largemouth", lat, lng, time=time,
                                   client_id=cid, location_source=source)

    def test_saved_without_a_position(self):
        store = self.mod.CatchStore()
        cid, created = self.save(store, None, None, "gps", "cid_nopos_00001")
        c = store.get(cid, ME)
        self.assertTrue(created)
        self.assertIsNone(c.lat)
        self.assertIsNone(c.lng)
        self.assertEqual(c.location_source, "none")

    def test_zero_zero_and_half_positions_are_no_position(self):
        store = self.mod.CatchStore()
        for i, (lat, lng) in enumerate([(0, 0), (33.6, None), (95, -83), (33.6, -200)]):
            cid, _ = self.save(store, lat, lng, cid=f"cid_bad_pos_{i:04d}")
            c = store.get(cid, ME)
            self.assertEqual((c.lat, c.lng, c.location_source), (None, None, "none"), (lat, lng))

    def test_sources(self):
        store = self.mod.CatchStore()
        a, _ = self.save(store, 33.66, -83.6, "photo", "cid_src_000001")
        b, _ = self.save(store, 33.67, -83.6, "bogus", "cid_src_000002")
        self.assertEqual(store.get(a, ME).location_source, "photo")
        self.assertIsNone(store.get(b, ME).location_source)   # unknown source from an older app

    def test_no_position_catches_are_never_merged_by_the_heuristic(self):
        store = self.mod.CatchStore()
        self.save(store, None, None)
        _, created = self.save(store, None, None)
        self.assertTrue(created)   # two fish, same minute, no position: both kept
        self.assertEqual(len(store.list_by_user(ME, limit=10)), 2)

    def test_edit_adds_and_removes_a_position(self):
        store = self.mod.CatchStore()
        cid, _ = self.save(store, None, None, cid="cid_edit_000001")
        existing = store.get(cid, ME)
        f = self.mod.location_source_for_update
        store.update(cid, ME, lat=33.66, lng=-83.6, **f(existing, 33.66, -83.6, None))
        c = store.get(cid, ME)
        self.assertEqual((round(c.lat, 2), c.location_source), (33.66, "manual"))
        store.update(cid, ME, lat=None, lng=None, **f(c, None, None, None))
        c = store.get(cid, ME)
        self.assertEqual((c.lat, c.lng, c.location_source), (None, None, "none"))
        self.assertEqual(f(SimpleNamespace(lat=33.6), 33.7, -83.6, None), {})       # moved, source unchanged
        self.assertEqual(f(SimpleNamespace(lat=33.6), 33.7, -83.6, "manual"), {"location_source": "manual"})

    def test_old_sqlite_files_lose_the_not_null(self):
        conn = sqlite3.connect(self.path)
        conn.execute("""CREATE TABLE catches (id TEXT PRIMARY KEY, email TEXT NOT NULL, date TEXT NOT NULL,
            time TEXT, species TEXT NOT NULL, weight REAL, length REAL, lure TEXT, color TEXT, notes TEXT,
            photo_url TEXT, lat REAL NOT NULL, lng REAL NOT NULL, lake_id TEXT, lake_type TEXT,
            lake_name TEXT, city TEXT, state TEXT, source TEXT, created_at TEXT)""")
        conn.execute("INSERT INTO catches (id, email, date, species, lat, lng, lake_type, source, created_at) "
                     "VALUES ('old1', ?, '2025-05-01', 'largemouth', 33.5, -83.5, 'unresolved', 'manual', '2025-05-01T00:00:00')", (ME,))
        conn.commit()
        conn.close()
        store = self.mod.CatchStore()
        self.assertEqual(round(store.get("old1", ME).lat, 1), 33.5)   # rows kept
        cid, _ = self.save(store, None, None)
        self.assertIsNone(store.get(cid, ME).lat)
        self.mod.CatchStore()   # a second start doesn't rebuild again or fail
        self.assertEqual(len(store.list_by_user(ME, limit=10)), 2)


class GuardTests(unittest.TestCase):
    def test_moved(self):
        from app.services.catch_weather import retimed_or_moved
        old = SimpleNamespace(date="2026-12-20", time="07:10", lat=None, lng=None)
        self.assertTrue(retimed_or_moved(old, None, None, 33.6, -83.6))     # position added
        self.assertFalse(retimed_or_moved(old, None, None, None, None))
        self.assertFalse(retimed_or_moved(SimpleNamespace(date="2026-12-20", time="07:10", lat=33.6, lng=-83.6),
                                          None, None, None, None))

    def test_dates_skip_no_position(self):
        from app.services.catch_dates import assess
        self.assertIsNone(assess(SimpleNamespace(date="2026-12-20", time="23:30", state="GA", lat=None, lng=None)))


if __name__ == "__main__":
    unittest.main()
