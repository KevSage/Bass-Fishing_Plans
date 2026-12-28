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
        from app.services import custom_lakes as custom_mod
        self.custom_mod = custom_mod
        self._orig_custom_path = custom_mod.CustomLakeStore._sqlite_path
        custom_mod.CustomLakeStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "u.sqlite3")
        self._orig_current = lk.current
        snapshot = keys()
        lk.current = lambda: snapshot
        self.store = catches_mod.CatchStore()

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig_path
        self.custom_mod.CustomLakeStore._sqlite_path = self._orig_custom_path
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


    def test_backfill_keys_a_loosely_named_catch_by_its_position(self):
        traced = keys()
        traced.catalog.append({"name": "Traced Lake", "state": "GA", "catalog_id": "traced-lake-ga",
                               "anchors": SQUARE, "bbox": [-83.61, 33.69, -83.59, 33.71]})
        lk.current = lambda: traced
        cid = self.store.create("a@x.com", "2026-12-20", "largemouth", 33.70, -83.60, time="09:00",
                                lake_type="unresolved", lake_name="Hard labor creek")
        self.store._update_fields(cid, "a@x.com", lake_key=None)
        r = lk.backfill_catch_keys(["a@x.com"], dry_run=False)
        self.assertEqual(r["users"][0]["by_position"], {"Hard labor creek -> cat:traced-lake-ga": 1})
        self.assertEqual(self.store.get(cid, "a@x.com").lake_key, "cat:traced-lake-ga")


SQUARE = [{"lat": 33.69, "lng": -83.61}, {"lat": 33.69, "lng": -83.59},
          {"lat": 33.71, "lng": -83.59}, {"lat": 33.71, "lng": -83.61}]


class PositionTests(unittest.TestCase):
    def setUp(self):
        self.k = lk.LakeKeys([{"name": "Traced Lake", "state": "GA", "anchors": SQUARE,
                               "bbox": [-83.61, 33.69, -83.59, 33.71]},
                              {"name": "Untraced Lake", "state": "GA", "latitude": 33.80, "longitude": -83.60}])

    def test_inside_the_outline_or_on_the_bank(self):
        self.assertEqual(self.k.for_position(33.70, -83.60), "cat:traced-lake-ga")
        self.assertEqual(self.k.for_position(33.7118, -83.60), "cat:traced-lake-ga")   # ~200 m off the edge

    def test_far_from_any_outline_or_only_near_a_center_point(self):
        self.assertIsNone(self.k.for_position(33.72, -83.60))      # ~1.1 km off
        self.assertIsNone(self.k.for_position(33.80, -83.60))      # untraced lake's center
        self.assertIsNone(self.k.for_position(None, None))


class OtherTablesTests(unittest.TestCase):
    """Favorites, sessions, waypoints and plans get keys on write."""

    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        self._orig_current = lk.current
        snapshot = keys()
        lk.current = lambda: snapshot

    def tearDown(self):
        lk.current = self._orig_current
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_session_key_uses_track_for_duplicate_names(self):
        from app.services.fishing_sessions import session_lake_key
        track = [{"lat": 28.08, "lng": -81.54}, {"lat": 28.09, "lng": -81.55}, {"lat": 28.07, "lng": -81.53}]
        row = {"lake_type": "known", "lake_id": None, "lake_name": "Lake Marion", "track": track}
        self.assertEqual(session_lake_key(row), "cat:lake-marion-fl")
        self.assertEqual(session_lake_key({"lake_type": "usgs", "lake_id": "00331190"}), "cat:lake-lanier-ga")
        self.assertIsNone(session_lake_key({"lake_type": "unidentified", "lake_name": "Unidentified water"}))

    def test_waypoint_keyed_on_create_edit_and_lake_match(self):
        from app.services.waypoints import WaypointStore
        store = WaypointStore(db_path=os.path.join(self.tmp.name, "w.sqlite3"))
        base = {"id": "wp_00000001", "lat": 33.66, "lng": -83.60, "name": "Dock", "category": "dock",
                "client_updated_at": "2026-12-27T10:00:00Z"}
        res = store.sync("a@x.com", [base], None,
                         resolver=lambda lat, lng: {"lake_type": "known", "lake_id": "Hard Labor Creek Reservoir",
                                                    "lake_name": "Hard Labor Creek Reservoir"})
        self.assertEqual(res["results"][0]["waypoint"]["lake_key"], "cat:hard-labor-creek-reservoir-ga")
        edit = {**base, "lake_type": "custom", "lake_id": "custom_p1", "lake_name": "Pond",
                "client_updated_at": "2026-12-27T11:00:00Z"}
        res = store.sync("a@x.com", [edit], None)
        self.assertEqual(res["results"][0]["waypoint"]["lake_key"], "custom:custom_p1")

    def test_favorite_keyed_with_position_and_left_alone_without(self):
        from app.services import user_lakes
        orig = user_lakes.UserLakeStore._sqlite_path
        user_lakes.UserLakeStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "f.sqlite3")
        try:
            store = user_lakes.UserLakeStore()
            store.add("a@x.com", "Lake Marion", "known", 28.1, -81.5)
            store.add("a@x.com", "Hard Labor Creek Reservoir", "known")
            got = {f.lake_id: f.lake_key for f in store.list_by_user("a@x.com")}
            self.assertEqual(got["Lake Marion"], "cat:lake-marion-fl")
            self.assertEqual(got["Hard Labor Creek Reservoir"], "cat:hard-labor-creek-reservoir-ga")
            store.add("b@x.com", "Lake Marion", "known")  # old app: no position, ambiguous name
            self.assertIsNone(store.list_by_user("b@x.com")[0].lake_key)
        finally:
            user_lakes.UserLakeStore._sqlite_path = orig

    def test_plan_key(self):
        self.assertEqual(lk.plan_lake_key("a@x.com", "custom:abc", "Anything", None, None), "custom:abc")
        self.assertEqual(lk.plan_lake_key("a@x.com", "bogus", "Lake Marion", 33.5, -80.4), "cat:lake-marion-sc")
        self.assertEqual(lk.plan_lake_key("a@x.com", None, "Hard Labor Creek Reservoir", None, None),
                         "cat:hard-labor-creek-reservoir-ga")


if __name__ == "__main__":
    unittest.main()
