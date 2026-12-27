"""Waypoint store tests. Run from apps/api:  python3 -m unittest discover -s tests -v"""

import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.waypoints import WaypointError, WaypointStore  # noqa: E402

A, B = "a@example.com", "b@example.com"


def wp(wid="wp-00000001", t="2027-01-01T10:00:00.000Z", **kw):
    d = {"id": wid, "client_updated_at": t, "lat": 33.97, "lng": -84.38, "name": "Dock 1", "category": "dock"}
    d.update(kw)
    return d


class WaypointStoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.s = WaypointStore(db_path=os.path.join(self.tmp.name, "w.sqlite3"))

    def tearDown(self):
        self.tmp.cleanup()

    def test_create_and_resend_is_idempotent(self):
        self.assertEqual(self.s.apply(A, wp())[0], "created")
        self.assertEqual(self.s.apply(A, wp())[0], "updated")      # same version resent
        self.assertEqual(len(self.s.list(A)), 1)

    def test_owner_isolation(self):
        self.s.apply(A, wp())
        with self.assertRaises(PermissionError):
            self.s.apply(B, wp(name="hijack"))
        self.assertEqual(self.s.list(B), [])
        self.assertEqual(self.s.list(A)[0]["name"], "Dock 1")
        out = self.s.sync(B, [wp(name="hijack")], None)
        self.assertEqual(out["results"][0]["result"], "rejected")
        self.assertEqual(out["changes"], [])

    def test_older_edit_is_ignored(self):
        self.s.apply(A, wp(t="2027-01-01T10:05:00.000Z", name="new"))
        res, row = self.s.apply(A, wp(t="2027-01-01T10:01:00.000Z", name="old"))
        self.assertEqual(res, "stale")
        self.assertEqual(row["name"], "new")

    def test_delete_is_tombstone_and_wins_over_older_edit(self):
        self.s.apply(A, wp())
        self.assertEqual(self.s.apply(A, {"id": "wp-00000001", "deleted": True,
                                          "client_updated_at": "2027-01-01T11:00:00.000Z"})[0], "deleted")
        self.assertEqual(self.s.list(A), [])
        self.assertEqual(self.s.apply(A, wp(t="2027-01-01T12:00:00.000Z"))[0], "stale")   # no resurrection
        self.assertEqual(self.s.list(A), [])

    def test_delete_before_first_sync(self):
        res, _ = self.s.apply(A, {"id": "wp-00000009", "deleted": True, "client_updated_at": "2027-01-01T10:00:00.000Z"})
        self.assertEqual(res, "deleted")
        self.assertEqual(self.s.apply(A, wp("wp-00000009"))[0], "stale")
        self.assertEqual(self.s.list(A), [])

    def test_sync_since_returns_changes_and_tombstones(self):
        first = self.s.sync(A, [wp(), wp("wp-00000002", name="Laydown", category="laydown")], None)
        self.assertEqual(len(first["changes"]), 2)
        t0 = first["server_time"]
        time.sleep(0.01)
        self.assertEqual(self.s.sync(A, [], t0)["changes"], [])
        self.s.apply(A, {"id": "wp-00000002", "deleted": True, "client_updated_at": "2027-01-02T00:00:00.000Z"})
        ch = self.s.sync(A, [], t0)["changes"]
        self.assertEqual([(c["id"], c["deleted"]) for c in ch], [("wp-00000002", True)])

    def test_import_duplicate_merges(self):
        self.assertEqual(self.s.apply(A, wp(source="import", source_id="gpx:abc:WP001"))[0], "created")
        res, row = self.s.apply(A, wp("wp-00000077", source="import", source_id="gpx:abc:WP001"))
        self.assertEqual(res, "merged")
        self.assertEqual(row["id"], "wp-00000001")
        self.assertEqual(len(self.s.list(A)), 1)
        # Another account importing the same file gets its own point.
        self.assertEqual(self.s.apply(B, wp("wp-00000078", source="import", source_id="gpx:abc:WP001"))[0], "created")

    def test_validation(self):
        for bad in (wp(lat=None), wp(lat=91), wp(lng="x"), wp(id="short"), wp(client_updated_at="")):
            with self.assertRaises(WaypointError):
                self.s.apply(A, bad)
        _, row = self.s.apply(A, wp(category="Spaceship", tags=["Point", "point", " hump "], depth_ft=-3, name=" "))
        self.assertEqual(row["category"], "other")
        self.assertEqual(row["tags"], ["point", "hump"])
        self.assertIsNone(row["depth_ft"])
        self.assertEqual(row["name"], "Waypoint")
        _, row = self.s.apply(A, wp("wp-00000003", depth_ft=12.34))
        self.assertEqual((row["depth_ft"], row["depth_source"]), (12.3, "manual"))

    def test_resolver_names_new_points_only(self):
        lake = lambda lat, lng: {"lake_type": "usgs", "lake_id": "34973819", "lake_name": "Bull Sluice Lake"}
        out = self.s.sync(A, [wp(), wp("wp-00000002", lake_id="mine", lake_type="custom")], None, lake)
        by = {r["id"]: r["waypoint"] for r in out["results"]}
        self.assertEqual(by["wp-00000001"]["lake_name"], "Bull Sluice Lake")
        self.assertEqual(by["wp-00000002"]["lake_id"], "mine")
        self.assertEqual(self.s.list(A, "34973819")[0]["id"], "wp-00000001")
        boom = lambda lat, lng: 1 / 0
        out = self.s.sync(A, [wp("wp-00000003")], None, boom)       # matcher failure never fails sync
        self.assertEqual(out["results"][0]["result"], "created")

    def test_lake_filter_and_delete_all(self):
        self.s.apply(A, wp(lake_id="34973819", lake_type="usgs"))
        self.s.apply(A, wp("wp-00000002", lake_id="other"))
        self.s.apply(B, wp("wp-00000003"))
        self.assertEqual(len(self.s.list(A, "34973819")), 1)
        self.assertEqual(self.s.delete_all(A), 2)
        self.assertEqual(self.s.list(A), [])
        self.assertEqual(len(self.s.list(B)), 1)


if __name__ == "__main__":
    unittest.main()
