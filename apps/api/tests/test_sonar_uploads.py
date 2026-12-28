"""Fishfinder uploads (services/sonar_uploads.py, routes/sonar.py) with synthetic Deeper files."""

import asyncio
import base64
import gzip
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import sonar_uploads as su  # noqa: E402

ME, OTHER = "me@example.com", "other@example.com"
LAT0, LNG0 = 33.700, -83.700
# A square "lake" about 330 m x 330 m
SQUARE = [(LAT0 - 0.0015, LNG0 - 0.0018), (LAT0 - 0.0015, LNG0 + 0.0018),
          (LAT0 + 0.0015, LNG0 + 0.0018), (LAT0 + 0.0015, LNG0 - 0.0018)]
KEY = "custom:lake1"


def deeper_csv(lines=4, lat_from=-0.0012, lat_to=0.0012, lng_from=-0.0014, lng_to=0.0004, t0=1689500000000,
               lat_shift=0.0, depth_m=lambda i: 3.0 + (i % 50) * 0.1):
    """Lawnmower passes: GPS rows at 1 Hz, depth rows at 10 Hz without positions (Deeper's layout)."""
    rows = ["latitude,longtitude,depth,temperature,time"]
    t = t0
    i = 0
    for k in range(lines):
        lat = LAT0 + lat_shift + lat_from + (lat_to - lat_from) * k / max(1, lines - 1)
        a, b = (lng_from, lng_to) if k % 2 == 0 else (lng_to, lng_from)
        steps = 60                                   # ~1 m/s boat
        for s in range(steps + 1):
            lng = LNG0 + a + (b - a) * s / steps
            rows.append(f"{lat:.7f},{lng:.7f},,0.0,{t}")
            for p in range(1, 10):
                rows.append(f",,{depth_m(i):.2f},12.5,{t + p * 100}")
                i += 1
            t += 1000
    return "\n".join(rows) + "\n"


class Base(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        self._free = os.environ.get("FREE_MODE")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import personal_charts
        self.pc = personal_charts
        personal_charts.PersonalChartStore.SQLITE_PATH = os.path.join(self.tmp.name, "pc.sqlite3")
        self.store = su.SonarScanStore(sqlite_path=os.path.join(self.tmp.name, "scans.sqlite3"))
        self._orig_store = su.SonarScanStore
        tmpdir = self.tmp.name
        orig = su.SonarScanStore

        class TmpStore(orig):
            def __init__(self, sqlite_path=None):
                super().__init__(sqlite_path or os.path.join(tmpdir, "scans.sqlite3"))
        su.SonarScanStore = TmpStore
        self._orig_outline = su.water_outline

        async def outline(lake_key, email):
            return {"name": "Test Lake", "gnis_id": "", "acres": 27.0, "rings": [SQUARE]} if lake_key == KEY else None
        su.water_outline = outline

    def tearDown(self):
        su.SonarScanStore = self._orig_store
        su.water_outline = self._orig_outline
        self.pc.PersonalChartStore.SQLITE_PATH = None
        self.tmp.cleanup()
        for k, v in (("DATABASE_URL", self._db), ("FREE_MODE", self._free)):
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def stage(self, text, key=KEY, email=ME):
        return asyncio.run(su.stage(email, key, text, label="scan_data.csv"))

    def add(self, scan_id, email=ME):
        return asyncio.run(su.add(email, scan_id))

    def chart(self, email=ME):
        return self.pc.PersonalChartStore().find_by_lake(email, KEY)


class FormatTests(Base):
    def test_supported_and_not_yet(self):
        f = su.formats_public()
        self.assertEqual([x["id"] for x in f["formats"]], ["deeper_csv"])
        self.assertEqual(f["not_supported_yet"][0]["label"], "Humminbird")

    def test_unsupported_file_is_refused_politely(self):
        with self.assertRaisesRegex(ValueError, "isn't a supported"):
            self.stage("date,lure,weight\n2026-12-20,jig,3.1\n")

    def test_scan_without_positions_explains_gps_mode(self):
        text = "latitude,longtitude,depth,temperature,time\n,,3.2,12,1000\n,,3.3,12,1100\n"
        with self.assertRaisesRegex(ValueError, "Boat or On-shore GPS"):
            self.stage(text)


class StageTests(Base):
    def test_review_summary_and_nothing_changes_yet(self):
        s = self.stage(deeper_csv())
        self.assertEqual(s["status"], "staged")
        sm = s["summary"]
        self.assertGreater(sm["readings"], 1500)
        self.assertEqual(sm["lake_check"], "match")
        self.assertLessEqual(len(sm["path"]), su.PATH_POINTS)
        self.assertEqual(sm["depth_ft"]["min"], 10)            # 3.0 m
        self.assertIn(sm["depth_ft"]["max"], (26, 27))         # ~7.9 m
        self.assertIsNone(self.chart())

    def test_scan_on_another_water_is_flagged(self):
        s = self.stage(deeper_csv(lat_shift=0.02))
        self.assertEqual(s["summary"]["lake_check"], "elsewhere")

    def test_water_without_outline(self):
        self.assertEqual(self.stage(deeper_csv(), key="gnis:999")["summary"]["lake_check"], "no_outline")


class AddTests(Base):
    def test_add_builds_the_chart_and_reports_new_area(self):
        s = self.stage(deeper_csv())
        r = self.add(s["id"])
        self.assertEqual(self.store.get(ME, s["id"])["status"], "added")
        self.assertGreater(r["newly_charted_acres"]["total"], 0)
        self.assertEqual(r["newly_charted_acres"]["total"], r["charted_acres"]["total"])
        self.assertEqual(r["readings_added"], s["summary"]["readings"])
        c = self.chart()
        self.assertEqual((c["id"], c["version"]), (r["chart_id"], 1))

    def test_same_file_again_adds_nothing(self):
        text = deeper_csv()
        self.add(self.stage(text)["id"])
        again = self.stage(text)
        self.assertTrue(again["summary"]["already_added"])
        r = self.add(again["id"])
        self.assertEqual((r["newly_charted_acres"]["total"], r["readings_added"]), (0, 0))
        self.assertEqual(len(self.chart()["scan_hashes"]), 1)
        self.assertEqual((r["chart_version"], self.chart()["version"]), (1, 1))   # no needless rebuild

    def test_second_trip_in_new_water_adds_area_and_bumps_version(self):
        first = self.add(self.stage(deeper_csv())["id"])
        second = self.add(self.stage(deeper_csv(lng_from=0.0008, lng_to=0.0016, t0=1690000000000))["id"])
        self.assertGreater(second["newly_charted_acres"]["total"], 0)
        self.assertGreater(second["charted_acres"]["total"], first["charted_acres"]["total"])
        self.assertEqual(second["chart_version"], 2)
        self.assertEqual(second["chart_id"], first["chart_id"])

    def test_overlapping_pass_does_not_inflate_measured_area(self):
        first = self.add(self.stage(deeper_csv())["id"])
        again = self.add(self.stage(deeper_csv(t0=1690000000000, depth_m=lambda i: 3.1 + (i % 50) * 0.1))["id"])
        self.assertLessEqual(again["newly_charted_acres"]["measured"], 0.1)
        self.assertAlmostEqual(again["charted_acres"]["measured"], first["charted_acres"]["measured"], delta=0.1)

    def test_failed_build_leaves_the_existing_map(self):
        first = self.add(self.stage(deeper_csv())["id"])
        orig = su.build_chart
        su.build_chart = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom"))
        try:
            s = self.stage(deeper_csv(lng_from=0.0008, lng_to=0.0016, t0=1690000000000))
            self.assertEqual(self.add(s["id"]), {})
        finally:
            su.build_chart = orig
        row = self.store.get(ME, s["id"])
        self.assertEqual(row["status"], "failed")
        self.assertIn("unchanged", row["error"])
        self.assertEqual(self.chart()["version"], 1)
        self.assertEqual(self.chart()["id"], first["chart_id"])

    def test_charts_and_scans_are_private(self):
        s = self.stage(deeper_csv())
        self.add(s["id"])
        self.assertIsNone(self.store.get(OTHER, s["id"]))
        self.assertIsNone(self.chart(OTHER))


class RemoveTests(Base):
    def test_removing_scans_rebuilds_then_deletes_the_chart(self):
        a = self.stage(deeper_csv())
        b = self.stage(deeper_csv(lng_from=0.0008, lng_to=0.0016, t0=1690000000000))
        self.add(a["id"])
        both = self.add(b["id"])
        out = asyncio.run(su.remove(ME, b["id"]))
        self.assertLess(out["charted_acres"]["total"], both["charted_acres"]["total"])
        self.assertEqual(len(self.chart()["scan_hashes"]), 1)
        asyncio.run(su.remove(ME, a["id"]))
        self.assertIsNone(self.chart())

    def test_discarding_a_staged_file_changes_nothing(self):
        s = self.stage(deeper_csv())
        self.assertEqual(asyncio.run(su.remove(ME, s["id"])), {"removed": True})
        self.assertIsNone(self.chart())


class EndpointTests(Base):
    def setUp(self):
        super().setUp()
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.client = TestClient(main.app)

    def test_formats_are_public(self):
        self.assertEqual(self.client.get("/mobile-auth/depth/formats").status_code, 200)

    def test_upload_is_pro(self):
        os.environ["FREE_MODE"] = "false"
        orig = su.can_upload
        su.can_upload = lambda email: False
        try:
            r = self.client.post("/mobile-auth/depth/scans", json={"email": ME, "lake_key": KEY, "text": deeper_csv()})
        finally:
            su.can_upload = orig
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["detail"]["code"], "pro_required")

    def test_stage_add_poll(self):
        os.environ["FREE_MODE"] = "true"
        body = {"email": ME, "lake_key": KEY, "filename": "scan_data.csv",
                "gzip_b64": base64.b64encode(gzip.compress(deeper_csv().encode())).decode()}
        s = self.client.post("/mobile-auth/depth/scans", json=body)
        self.assertEqual(s.status_code, 200, s.text)
        sid = s.json()["id"]
        a = self.client.post(f"/mobile-auth/depth/scans/{sid}/add", json={"email": ME})
        self.assertEqual(a.status_code, 202, a.text)
        g = self.client.get(f"/mobile-auth/depth/scans/{sid}", params={"email": ME}).json()
        self.assertEqual(g["status"], "added")                 # TestClient runs background tasks
        self.assertGreater(g["result"]["newly_charted_acres"]["total"], 0)
        again = self.client.post(f"/mobile-auth/depth/scans/{sid}/add", json={"email": ME})
        self.assertEqual(again.json()["status"], "added")       # double tap: no second build

    def test_off_lake_needs_confirmation(self):
        os.environ["FREE_MODE"] = "true"
        s = self.client.post("/mobile-auth/depth/scans",
                             json={"email": ME, "lake_key": KEY, "text": deeper_csv(lat_shift=0.02)}).json()
        r = self.client.post(f"/mobile-auth/depth/scans/{s['id']}/add", json={"email": ME})
        self.assertEqual(r.status_code, 409)
        ok = self.client.post(f"/mobile-auth/depth/scans/{s['id']}/add", json={"email": ME, "confirm_outside": True})
        self.assertEqual(ok.status_code, 202)

    def test_bad_lake_key(self):
        os.environ["FREE_MODE"] = "true"
        r = self.client.post("/mobile-auth/depth/scans", json={"email": ME, "lake_key": "Fox Lake", "text": "x"})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()
