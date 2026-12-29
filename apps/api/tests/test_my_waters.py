"""My Waters: order, home water, USGS waters, catch counts."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import lake_keys as lk  # noqa: E402

CATALOG = [
    {"name": "Hard Labor Creek Reservoir", "state": "GA", "city": "Rutledge", "latitude": 33.66,
     "longitude": -83.60, "bbox": [-83.62, 33.65, -83.58, 33.68], "anchors": [{"lat": 33.66, "lng": -83.6}]},
    {"name": "Fox Lake", "state": "GA", "city": "Bethlehem", "latitude": 33.93, "longitude": -83.71},
]
ME = "me@example.com"


class MyWatersTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches, custom_lakes, user_lakes, water_index
        self.patched = []
        for mod, cls, fname in ((catches, "CatchStore", "c.sqlite3"), (custom_lakes, "CustomLakeStore", "cl.sqlite3"),
                                (user_lakes, "UserLakeStore", "f.sqlite3")):
            klass = getattr(mod, cls)
            self.patched.append((klass, klass._sqlite_path))
            klass._sqlite_path = (lambda f: lambda _self: os.path.join(self.tmp.name, f))(fname)
        self._orig_current = lk.current
        snapshot = lk.LakeKeys([dict(l) for l in CATALOG], [{"gnis_id": "00320229", "nhd_ids": []}])
        lk.current = lambda: snapshot
        self.water_index = water_index
        self._orig_get = water_index.get
        water_index.get = lambda g: ({"gnis_id": g, "name": "Randy Poynter Lake", "state": "GA", "county": "Rockdale",
                                      "lat": 33.69, "lng": -84.0, "bbox": [-84.01, 33.68, -83.99, 33.70],
                                      "acres": 650} if g == "00320229" else None)
        self.favs = user_lakes.UserLakeStore()
        self.catches = catches.CatchStore()
        self.custom = custom_lakes.CustomLakeStore()

        self.favs.add(ME, "Hard Labor Creek Reservoir", "known")
        self.favs.add(ME, "Fox Lake", "known")
        self.cid = self.custom.create(ME, "Bull Sluice Lake", 34.0, -84.3, state="GA",
                                      anchors=[{"lat": 34.0, "lng": -84.31}, {"lat": 34.01, "lng": -84.29}])
        self.favs.add(ME, self.cid, "custom")
        self.favs.add(ME, "00320229", "usgs")
        for i in range(3):
            self.catches.create(ME, "2026-06-20", "largemouth", 33.66, -83.60, time=f"0{6 + i}:00",
                                lake_type="known", lake_id="Hard Labor Creek Reservoir",
                                lake_name="Hard Labor Creek Reservoir")

    def tearDown(self):
        for klass, orig in self.patched:
            klass._sqlite_path = orig
        lk.current = self._orig_current
        self.water_index.get = self._orig_get
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def waters(self):
        from app.services.my_waters import list_waters
        return list_waters(ME)

    def test_hydrates_every_kind_with_catch_counts(self):
        w = {x["name"]: x for x in self.waters()["waters"]}
        self.assertEqual(set(w), {"Hard Labor Creek Reservoir", "Fox Lake", "Bull Sluice Lake", "Randy Poynter Lake"})
        hl = w["Hard Labor Creek Reservoir"]
        self.assertEqual((hl["lake_key"], hl["catch_count"], hl["has_outline"]),
                         ("cat:hard-labor-creek-reservoir-ga", 3, True))
        self.assertEqual(w["Bull Sluice Lake"]["lake_key"], f"custom:{self.cid}")
        self.assertEqual(w["Bull Sluice Lake"]["bbox"], [-84.31, 34.0, -84.29, 34.01])
        self.assertEqual(w["Randy Poynter Lake"]["lake_key"], "gnis:00320229")
        self.assertEqual(w["Fox Lake"]["catch_count"], 0)
        self.assertEqual(w["Bull Sluice Lake"]["outline"], None)       # 2 pins: not an outline
        self.assertIsNone(w["Fox Lake"].get("outline"))

    def test_outline_is_simplified(self):
        from app.services.my_waters import OUTLINE_POINTS, simplify
        pins = [{"lat": 34 + i / 1000, "lng": -84 + i / 1000} for i in range(500)]
        out = simplify(pins)
        self.assertLessEqual(len(out), OUTLINE_POINTS)
        self.assertEqual(out[0], [-84.0, 34.0])

    def test_detailed_trace_beats_official_outline(self):
        """A 500-point hand-traced catalog shoreline is drawn instead of the USGS outline; a
        rough trace still gives way to it (Dec 28 2026)."""
        import math
        from unittest import mock
        from app.services import my_waters
        ring = [{"lat": 33.66 + 0.01 * math.sin(2 * math.pi * i / 500) * (1 + 0.3 * math.sin(i / 7)),
                 "lng": -83.60 + 0.015 * math.cos(2 * math.pi * i / 500)} for i in range(500)]
        official = [[-83.6, 33.65], [-83.59, 33.67], [-83.61, 33.67]]
        for anchors, want in ((ring, "curated"), ([{"lat": 33.66, "lng": -83.6}] * 8, "official")):
            lake = dict(CATALOG[0], anchors=anchors, usgs_gnis_id="00331445")
            with mock.patch.object(my_waters, "_catalog_lake", lambda keys, fav: lake), \
                 mock.patch.object(my_waters, "official_outline", lambda **kw: official):
                hl = next(x for x in self.waters()["waters"] if x["name"] == "Hard Labor Creek Reservoir")
            self.assertEqual(hl["outline_source"], want)
            if want == "curated":
                self.assertGreater(len(hl["outline"]), 100)               # the shape survives
                self.assertLessEqual(len(hl["outline"]), my_waters.OUTLINE_POINTS)
            else:
                self.assertEqual(hl["outline"], official)

    def test_order_is_saved_and_unlisted_waters_follow(self):
        from app.services.my_waters import set_order
        out = set_order(ME, [{"lake_type": "custom", "lake_id": self.cid},
                             {"lake_type": "known", "lake_id": "Fox Lake"},
                             {"lake_type": "known", "lake_id": "Not Saved"}])
        names = [x["name"] for x in out["waters"]]
        self.assertEqual(names[:2], ["Bull Sluice Lake", "Fox Lake"])
        self.assertEqual(len(names), 4)

    def test_home_water_set_moved_and_cleared(self):
        from app.services.my_waters import set_home
        self.assertEqual(set_home(ME, "known", "Fox Lake")["home"]["name"], "Fox Lake")
        out = set_home(ME, "custom", self.cid)
        self.assertEqual(out["home"]["name"], "Bull Sluice Lake")
        self.assertEqual(sum(1 for x in out["waters"] if x["is_home"]), 1)
        self.assertIsNone(set_home(ME, None, None)["home"])

    def test_home_must_be_saved_first(self):
        from app.services.my_waters import set_home
        with self.assertRaises(LookupError):
            set_home(ME, "known", "Lake Lanier")

    def test_endpoints(self):
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        client = TestClient(main.app)
        r = client.put("/mobile-auth/my-waters/home", json={"email": ME, "lake_type": "known", "lake_id": "Fox Lake"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["home"]["name"], "Fox Lake")
        self.assertEqual(client.put("/mobile-auth/my-waters/home",
                                    json={"email": ME, "lake_type": "known"}).status_code, 400)
        self.assertEqual(client.put("/mobile-auth/my-waters/home",
                                    json={"email": ME, "lake_type": "known", "lake_id": "Nope"}).status_code, 404)
        self.assertEqual(client.get("/mobile-auth/my-waters", params={"email": ME}).json()["total"], 4)


if __name__ == "__main__":
    unittest.main()
