"""Stable lake keys (services/lake_keys.py)."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import lake_keys as lk  # noqa: E402

CATALOG = [
    {"name": "Lake Marion", "state": "SC", "city": "Santee", "latitude": 33.53, "longitude": -80.36},
    {"name": "Lake Marion", "state": "FL", "city": "Haines City", "latitude": 28.08, "longitude": -81.54},
    {"name": "Hard Labor Creek Reservoir", "state": "GA", "city": "Rutledge", "latitude": 33.66, "longitude": -83.60},
    {"name": "Lake Lanier", "state": "GA", "city": "Buford", "latitude": 34.29, "longitude": -83.96,
     "usgs_gnis_id": "00331190"},
]
WATER = [
    {"gnis_id": "00331190", "nhd_ids": ["nhd-lanier-1", "nhd-lanier-2"]},
    {"gnis_id": "00320229", "nhd_ids": ["nhd-randy"]},
]


def keys():
    return lk.LakeKeys([dict(l) for l in CATALOG], WATER)


class CatalogIdTests(unittest.TestCase):
    def test_ids_are_slugs_and_duplicates_get_city(self):
        lakes = lk.ensure_catalog_ids([dict(l) for l in CATALOG])
        self.assertEqual([l["catalog_id"] for l in lakes],
                         ["lake-marion-sc", "lake-marion-fl", "hard-labor-creek-reservoir-ga", "lake-lanier-ga"])

    def test_existing_ids_kept_and_same_name_state_disambiguated(self):
        lakes = [{"name": "Fox Lake", "state": "GA", "city": "A", "catalog_id": "fox-lake-ga"},
                 {"name": "Fox Lake", "state": "GA", "city": "Bethlehem"}]
        lk.ensure_catalog_ids(lakes)
        self.assertEqual([l["catalog_id"] for l in lakes], ["fox-lake-ga", "fox-lake-ga-bethlehem"])

    def test_deterministic(self):
        a = lk.ensure_catalog_ids([dict(l) for l in CATALOG])
        b = lk.ensure_catalog_ids([dict(l) for l in CATALOG])
        self.assertEqual([l["catalog_id"] for l in a], [l["catalog_id"] for l in b])


class RowKeyTests(unittest.TestCase):
    def test_legacy_name_unique(self):
        self.assertEqual(keys().for_row("known", "Hard Labor Creek Reservoir"), "cat:hard-labor-creek-reservoir-ga")
        self.assertEqual(keys().for_row("known", "  hard labor creek reservoir "), "cat:hard-labor-creek-reservoir-ga")

    def test_legacy_duplicate_name_uses_position(self):
        k = keys()
        self.assertEqual(k.for_row("known", "Lake Marion", lat=33.5, lng=-80.4), "cat:lake-marion-sc")
        self.assertEqual(k.for_row("known", "Lake Marion", lat=28.1, lng=-81.5), "cat:lake-marion-fl")
        self.assertIsNone(k.for_row("known", "Lake Marion"))  # no position: don't guess

    def test_catalog_id_and_existing_key(self):
        k = keys()
        self.assertEqual(k.for_row("known", "lake-marion-fl"), "cat:lake-marion-fl")
        self.assertEqual(k.for_row("known", "cat:lake-marion-sc"), "cat:lake-marion-sc")

    def test_custom_and_unresolved(self):
        k = keys()
        self.assertEqual(k.for_row("custom", "custom_abc123"), "custom:custom_abc123")
        self.assertIsNone(k.for_row("unresolved", None, "Unknown Water"))
        self.assertIsNone(k.for_row("unidentified", None))
        self.assertIsNone(k.for_row("known", "Not A Catalog Lake"))

    def test_usgs_ids_canonicalize(self):
        k = keys()
        self.assertEqual(k.for_row("usgs", "00331190"), "cat:lake-lanier-ga")    # GNIS linked to catalog
        self.assertEqual(k.for_row("usgs", "nhd-lanier-2"), "cat:lake-lanier-ga")  # NHD piece of it
        self.assertEqual(k.for_row("usgs", "00320229"), "gnis:00320229")         # indexed, not in catalog
        self.assertEqual(k.for_row("usgs", "nhd-randy"), "gnis:00320229")
        self.assertEqual(k.for_row("usgs", "nhd-pond"), "nhd:nhd-pond")          # unnamed water


class CatchStoreKeyTests(unittest.TestCase):
    """Catches keep lake_key in step on create and update (SQLite)."""

    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches as catches_mod
        self.mod = catches_mod
        self._orig_path = catches_mod.CatchStore._sqlite_path
        catches_mod.CatchStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "c.sqlite3")
        self._orig_current = lk.current
        snapshot = keys()
        lk.current = lambda: snapshot
        self.store = catches_mod.CatchStore()

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig_path
        lk.current = self._orig_current
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_create_sets_key_and_update_follows_lake_change(self):
        cid = self.store.create("a@x.com", "2026-12-20", "largemouth", 33.52, -80.35, time="09:00",
                                lake_type="known", lake_id="Lake Marion", lake_name="Lake Marion")
        self.assertEqual(self.store.get(cid, "a@x.com").lake_key, "cat:lake-marion-sc")
        self.store.update(cid, "a@x.com", lake_type="custom", lake_id="custom_x1", lake_name="My Pond")
        self.assertEqual(self.store.get(cid, "a@x.com").lake_key, "custom:custom_x1")
        self.store.update(cid, "a@x.com", notes="no lake change")
        self.assertEqual(self.store.get(cid, "a@x.com").lake_key, "custom:custom_x1")

    def test_backfill_dry_run_then_apply(self):
        cid = self.store.create("a@x.com", "2026-12-20", "largemouth", 33.66, -83.60, time="09:00",
                                lake_type="known", lake_id="Hard Labor Creek Reservoir",
                                lake_name="Hard Labor Creek Reservoir")
        self.store._update_fields(cid, "a@x.com", lake_key=None)  # a legacy row
        self.store.create("a@x.com", "2026-12-21", "largemouth", 30.0, -85.0, time="09:00")  # unresolved
        r = lk.backfill_catch_keys(["a@x.com"], dry_run=True)
        self.assertEqual((r["set"], r["unkeyed"]), (1, 1))
        self.assertIsNone(self.store.get(cid, "a@x.com").lake_key)
        lk.backfill_catch_keys(["a@x.com"], dry_run=False)
        self.assertEqual(self.store.get(cid, "a@x.com").lake_key, "cat:hard-labor-creek-reservoir-ga")
        self.assertEqual(lk.backfill_catch_keys(["a@x.com"], dry_run=True)["set"], 0)


if __name__ == "__main__":
    unittest.main()
