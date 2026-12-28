"""Water index: dam-inventory names, compact rows, prefix search."""

import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services import water_index as wi  # noqa: E402
from scripts.build_nid_lakes import clean, names_for  # noqa: E402


class NidNameTests(unittest.TestCase):
    def test_reservoir_names_from_dam_records(self):
        self.assertEqual(clean("Lake Juliette Dam"), "Lake Juliette")
        self.assertEqual(clean("Toledo Bend (Res)"), "Toledo Bend Reservoir")
        self.assertEqual(clean("Clark Hill Dam & Lake"), "Clark Hill Lake")
        self.assertEqual(clean("Ross Barnett Reservoir Dam"), "Ross Barnett Reservoir")
        self.assertEqual(clean("LAKE TOWNSEND DAM"), "Lake Townsend")
        self.assertEqual(clean("Middleton Reservoir Dam No 2"), "Middleton Reservoir")

    def test_leftover_dam_text_is_cleaned(self):
        self.assertEqual(clean("Lake Dalecarlia Dam (East)"), "Lake Dalecarlia")
        self.assertEqual(clean("Dark Brook Reservoir Dam &"), "Dark Brook Reservoir")
        self.assertEqual(clean("Conway Rose Dam, Lake Wackena"), "Lake Wackena")
        self.assertEqual(clean("Blue Lake Dam, Eagle Valley Lake"), "Blue Lake")
        self.assertEqual(clean("Turtle Lake (Upper)"), "Turtle Lake (Upper)")   # may be a different lake

    def test_structures_and_industrial_water_are_not_lakes(self):
        for n in ("Juliette Power Dam", "Toledo Bend Saddle Dike 2", "Plant Scherer Main Storage Pond Dam",
                  "Nekoosa Packaging Wastewater Pond 6 Dam", "Upper Lake Fork Creek WS SCS Site 10a Dam",
                  "Ash Pond Dam", "Kentucky River Lock and Dam 1", "Boron Tails Pond 6 Dam"):
            self.assertIsNone(clean(n), n)

    def test_other_names_win_and_former_names_become_alternates(self):
        self.assertEqual(names_for("Kentucky Dam", "Kentucky Lake", ""), ("Kentucky Lake", []))
        self.assertEqual(names_for("J. Strom Thurmond Dam", "J. Strom Thurmond Lake", "Clark Hill Dam & Lake"),
                         ("J. Strom Thurmond Lake", ["Clark Hill Lake"]))
        self.assertEqual(names_for("Plant Scherer Main Storage Pond Dam", "Lake Juliette Dam", ""), ("Lake Juliette", []))
        self.assertEqual(names_for("Juliette Power Dam", "", ""), (None, []))


def _row(gid, name, nhd, acres, by_point=False, aliases=None):
    r = {"gnis_id": gid, "name": name, "kind": "reservoir", "state": "GA", "county": None, "lat": 33.0, "lng": -83.0,
         "acres": acres, "nhd_ids": [nhd], "bbox": [-83.1, 32.9, -82.9, 33.1], "aliases": list(aliases or [])}
    if by_point:
        r["_by_point"] = True
    return r


def _nid(nid, name, acres, alts=()):
    return {"nid": nid, "name": name, "alts": list(alts), "state": "GA", "county": "Monroe",
            "lat": 33.03, "lng": -83.75, "acres": acres}


def _poly(pid, acres, gnis=None):
    return {"id": pid, "gnis_id": gnis, "acres": acres, "bbox": [-83.8, 33.0, -83.7, 33.1]}


class PickPolygonTests(unittest.TestCase):
    def test_the_reservoir_not_the_pond_by_the_dam(self):
        polys = [_poly("pond", 4), _poly("lake", 3342), _poly("other", 9000)]
        self.assertEqual(wi.pick_polygon(polys, 3600)["id"], "lake")

    def test_nothing_when_no_polygon_is_the_right_size(self):
        self.assertIsNone(wi.pick_polygon([_poly("pond", 4), _poly("big", 50000)], 3600))
        self.assertIsNone(wi.pick_polygon([], 3600))


class ApplyNidTests(unittest.TestCase):
    def test_unnamed_polygon_becomes_a_new_lake(self):
        rows = []
        out = wi.apply_nid("GA", rows, set(), [(_nid("GA04557", "Lake Juliette", 3600), _poly("P1", 3342))])
        self.assertEqual(out["nid_added"], 1)
        self.assertEqual(rows[0]["gnis_id"], "nid-GA04557")
        self.assertEqual(rows[0]["name"], "Lake Juliette")
        self.assertEqual(rows[0]["nhd_ids"], ["P1"])
        self.assertTrue(wi.is_index_id(rows[0]["gnis_id"]))

    def test_official_names_are_never_replaced_only_aliased(self):
        rows = [_row("00354784", "Blue Ridge Lake", "P1", 3018)]
        out = wi.apply_nid("GA", rows, set(), [(_nid("GA1", "Lake Toccoa", 3290), _poly("P1", 3018, gnis="00354784"))])
        self.assertEqual(rows[0]["name"], "Blue Ridge Lake")
        self.assertEqual(rows[0]["aliases"], ["Lake Toccoa"])
        self.assertEqual(out["nid_renamed"], [])

    def test_a_name_attached_only_by_point_gives_way_to_the_reservoir(self):
        rows = [_row("00679590", "White Lake", "P1", 24724, by_point=True)]
        matches = [(_nid("MS1", "Ross Barnett Reservoir", 33000), _poly("P1", 24724)),
                   (_nid("MS2", "Some Other Reservoir", 30000), _poly("P1", 24724))]
        wi.apply_nid("MS", rows, set(), matches)
        self.assertEqual(rows[0]["name"], "Ross Barnett Reservoir")      # the first (largest) dam wins
        self.assertEqual(rows[0]["aliases"], ["White Lake", "Some Other Reservoir"])

    def test_a_variant_of_the_same_name_never_replaces_it(self):
        for old, new in [("De Queen Lake", "Dequeen Lake"), ("Par Pond", "D.O.E. Savannah River Par Pond Lower"),
                         ("San Bernard Reservoir Number 3", "San Bernard Reservoir No 1"),
                         ("Upper Lake Toxaway", "Lake Toxaway Lower"), ("Jesse McNeel Lake Number 5", "Jesse Mcneel Lake No 5")]:
            rows = [_row("1", old, "P1", 1600, by_point=True)]
            out = wi.apply_nid("AR", rows, set(), [(_nid("X", new, 1700), _poly("P1", 1600))])
            self.assertEqual(rows[0]["name"], old, old)
            self.assertIn(new, rows[0]["aliases"])
            self.assertEqual(out["nid_renamed"], [])

    def test_a_name_that_says_nothing_gives_way(self):
        rows = [_row("1", "Lake 2", "P1", 900, by_point=True)]
        wi.apply_nid("TX", rows, set(), [(_nid("X", "Kaufman City Lake", 950), _poly("P1", 900))])
        self.assertEqual(rows[0]["name"], "Kaufman City Lake")
        self.assertTrue(wi.same_base("Spring Pond", "Upper Spring Pond"))
        self.assertFalse(wi.same_base("Hammond Lake", "Ray Roberts Lake"))

    def test_polygon_labelled_with_an_unindexed_gnis_id_is_still_added(self):
        rows = []
        wi.apply_nid("TX", rows, set(), [(_nid("TX04388", "Lake Fork", 27690), _poly("P9", 26786, gnis="01855211"))])
        self.assertEqual([r["name"] for r in rows], ["Lake Fork"])

    def test_never_claims_a_polygon_twice(self):
        rows = []
        matches = [(_nid("TX1", "Toledo Bend Reservoir", 182490), _poly("P1", 165599)),
                   (_nid("TX2", "Toledo Bend Reservoir", 182490), _poly("P1", 165599))]
        wi.apply_nid("TX", rows, set(), matches)
        self.assertEqual(len(rows), 1)
        rows2 = []
        wi.apply_nid("LA", rows2, {"P1"}, matches[:1])                  # another state already has it
        self.assertEqual(rows2, [])

    def test_no_polygon_no_lake(self):
        rows = []
        self.assertEqual(wi.apply_nid("GA", rows, set(), [(_nid("GA9", "Hard Labor Creek Reservoir", 1400), None)])["nid_added"], 0)
        self.assertEqual(rows, [])


class RowAndSearchTests(unittest.TestCase):
    RAW = [
        {"gnis_id": "00322971", "name": "Lake Sidney Lanier", "kind": "reservoir", "state": "GA", "county": "Hall",
         "lat": 34.2, "lng": -83.95, "acres": 38293, "nhd_ids": ["a", "b"], "bbox": [-84.1, 34.1, -83.8, 34.5]},
        {"gnis_id": "00316644", "name": "Lanier Lake", "kind": "lake", "state": "GA", "county": None,
         "lat": 33.0, "lng": -84.0, "acres": 18, "nhd_ids": ["c"], "bbox": None},
        {"gnis_id": "00328300", "name": "Jackson Lake", "kind": "reservoir", "state": "GA", "county": "Butts",
         "lat": 33.4, "lng": -83.85, "acres": 3423, "nhd_ids": ["d"], "bbox": None},
        {"gnis_id": "00335836", "name": "J. Strom Thurmond Reservoir", "kind": "reservoir", "state": "GA",
         "county": "Columbia", "lat": 33.7, "lng": -82.3, "acres": 67891, "nhd_ids": ["e"], "bbox": None},
        {"gnis_id": "nid-GA04557", "name": "Lake Juliette", "kind": "reservoir", "state": "GA", "county": "Monroe",
         "lat": 33.05, "lng": -83.79, "acres": 3342, "nhd_ids": ["f"], "bbox": None, "aliases": ["Rum Creek Lake"]},
        {"gnis_id": "00679590", "name": "Ross Barnett Reservoir", "kind": "lake", "state": "MS", "county": None,
         "lat": 32.45, "lng": -90.0, "acres": 24724, "nhd_ids": ["g"], "bbox": None, "aliases": ["White Lake"]},
    ]

    def setUp(self):
        self._saved = dict(wi._cache)
        wi._build([dict(r) for r in self.RAW])
        wi._cache["loaded_at"] = 1e18      # never reload from the database in these tests

    def tearDown(self):
        wi._cache.update(self._saved)

    def names(self, q, **kw):
        return [r["name"] for r in wi.search(q, **kw)]

    def test_row_reads_like_a_dict(self):
        r = wi._rows()[0]
        self.assertEqual(r["name"], "Lake Sidney Lanier")
        self.assertEqual(r.get("acres"), 38293)
        self.assertIsNone(r.get("missing"))
        self.assertEqual({**r}["gnis_id"], "00322971")
        with self.assertRaises(KeyError):
            r["_n"]

    def test_size_wins_and_prefix_index_finds_word_starts(self):
        self.assertEqual(self.names("lanier")[:2], ["Lake Sidney Lanier", "Lanier Lake"])
        self.assertEqual(self.names("sidney lan")[0], "Lake Sidney Lanier")
        self.assertEqual(self.names("jack")[0], "Jackson Lake")

    def test_contains_fallback_when_nothing_starts_like_it(self):
        self.assertEqual(self.names("anier")[0], "Lake Sidney Lanier")

    def test_aliases_search_but_the_shown_name_stays(self):
        self.assertEqual(self.names("clarks hill"), ["J. Strom Thurmond Reservoir"])
        self.assertEqual(self.names("white lake"), ["Ross Barnett Reservoir"])
        self.assertEqual(self.names("rum creek"), ["Lake Juliette"])

    def test_state_filter_and_get(self):
        self.assertEqual(self.names("ross", state="GA"), [])
        self.assertEqual(wi.get("nid-GA04557")["name"], "Lake Juliette")
        self.assertEqual(wi.get("322971")["name"], "Lake Sidney Lanier")   # GNIS ids are zero-padded
        self.assertIsNone(wi.get("nid-XX0"))

    def test_matches_a_full_scan(self):
        """The prefix index must not lose any result a scan of every row would give."""
        for q in ("lanier", "lake", "j strom", "ross barnett", "juliette", "jackson lake"):
            qn = wi.core(q)
            brute = sorted(r.gnis_id for r in wi._rows()
                           if max(wi._match_score(qn, n) for n in (r._n, *r._alts)) > 200)
            fast = sorted(r["gnis_id"] for r in wi.search(q, limit=50)
                          if max(wi._match_score(qn, n) for n in (wi.core(r["name"]),) +
                                 wi._cache["by_id"][r["gnis_id"]]._alts) > 200)
            self.assertEqual(fast, brute, q)

    def test_nearby_is_nearest_first_within_the_radius_and_skips_ponds(self):
        rows = wi.nearby(33.1, -83.8, radius_mi=25)
        self.assertEqual([r["name"] for r in rows], ["Lake Juliette", "Lanier Lake", "Jackson Lake"])
        self.assertLess(rows[0]["miles"], rows[1]["miles"])
        self.assertEqual([r["name"] for r in wi.nearby(33.1, -83.8, radius_mi=5)], ["Lake Juliette"])
        self.assertEqual(wi.nearby(40.0, -100.0, radius_mi=100), [])
        self.assertNotIn("Lanier Lake", [r["name"] for r in wi.nearby(33.0, -84.0, radius_mi=5, min_acres=20)])

    def test_index_ids(self):
        self.assertTrue(wi.is_index_id("00320229"))
        self.assertTrue(wi.is_index_id("nid-GA04557"))
        self.assertFalse(wi.is_index_id("{abc-nhd-permanent-id}"))
        self.assertFalse(wi.is_index_id("nid-"))
        self.assertFalse(wi.is_index_id(None))


if __name__ == "__main__":
    unittest.main()


class AdminImportTests(unittest.TestCase):
    def setUp(self):
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:      # pragma: no cover
            self.skipTest(f"app not importable: {e}")
        from app.routes import admin
        self.admin = admin
        self.orig = (admin.ADMIN_PASSWORD, wi.import_state, wi.stats)
        admin.ADMIN_PASSWORD = "test-pw"
        self.ran = []

        async def fake_import(st):
            self.ran.append(st)
            if st == "MS":
                raise RuntimeError("USGS timeout")
            return {"state": st, "indexed": 1}
        wi.import_state = fake_import
        wi.stats = lambda: {"GA": 1}
        self.client = TestClient(main.app)
        self.h = {"X-Admin-Password": "test-pw"}

    def tearDown(self):
        self.admin.ADMIN_PASSWORD, wi.import_state, wi.stats = self.orig

    def test_background_import_runs_every_state_and_survives_a_failure(self):
        import asyncio
        self.assertEqual(self.client.post("/admin/import-water-index", json={"states": ["XX"]}, headers=self.h).status_code, 400)
        self.assertEqual(self.client.post("/admin/import-water-index", json={}, headers=self.h).status_code, 400)
        asyncio.run(self.admin._run_water_job(["GA", "MS", "TX"]))
        s = self.client.get("/admin/import-water-index/status", headers=self.h).json()
        self.assertEqual(self.ran, ["GA", "MS", "TX"])
        self.assertFalse(s["running"])
        self.assertEqual([d["state"] for d in s["done"]], ["GA", "MS", "TX"])
        self.assertIn("error", s["done"][1])
        self.assertEqual(s["total"], 1)

    def test_single_state_still_waits_for_the_result(self):
        r = self.client.post("/admin/import-water-index", json={"state": "ga"}, headers=self.h).json()
        self.assertEqual(r["state"], "ga")
        self.assertEqual(r["index_by_state"], {"GA": 1})

    def test_needs_the_admin_password(self):
        self.assertIn(self.client.get("/admin/import-water-index/status", headers={"X-Admin-Password": "nope"}).status_code, (401, 403))
