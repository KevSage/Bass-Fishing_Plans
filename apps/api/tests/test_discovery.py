"""Discovery (services/discovery.py + routes): series, track, detector, decisions. Synthetic data only."""

import asyncio
import math
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import discovery as dv  # noqa: E402

LAT0, LNG0 = 34.0, -84.35
M_LAT = 1 / 111320.0
M_LNG = 1 / (111320.0 * math.cos(math.radians(LAT0)))
T0 = 1765000000000


def csv_text(seconds, depth_at, pos_at, gps_every=1, dup_every=0, gaps=(), pings=9, temp=15.0):
    """Deeper layout: a GPS row each second (depth echoed, temp 0.0) then depth rows without positions."""
    rows = ["latitude,longtitude,depth,temperature,time"]
    for s in range(seconds):
        if any(a <= s < b for a, b in gaps):
            continue
        t = T0 + s * 1000
        if s % gps_every == 0:
            e, n = pos_at(s)
            rows.append(f"{LAT0 + n * M_LAT:.8f},{LNG0 + e * M_LNG:.8f},{depth_at(s):.3f},0.0,{t}")
        for p in range(1, pings + 1):
            rows.append(f",,{depth_at(s + p / 10):.3f},{temp},{t + p * 100}")
            if dup_every and p % dup_every == 0:
                rows.append(rows[-1])                          # exact duplicate row
    return "\n".join(rows) + "\n"


def straight(speed=1.0):
    return lambda s: (s * speed, 0.0)


def dip(center, width=25.0, base=3.0, extra=3.0):
    return lambda s: base + extra * math.exp(-((s - center) / width) ** 2)


class SeriesTests(unittest.TestCase):
    def test_bins_medians_last_fix_and_sentinels(self):
        s = dv.series(csv_text(10, lambda s: 4.0, straight(), dup_every=3))
        self.assertEqual(s["counts"]["duplicate_rows"], 30)
        r = s["rows"][3]
        self.assertEqual(r[0], 3)
        self.assertAlmostEqual(r[1], 4.0)
        self.assertEqual(r[2], 15.0)                          # zero temperature on GPS rows ignored
        self.assertAlmostEqual(r[4], LNG0 + 3 * M_LNG, places=7)
        self.assertIn("units_assumed_m_c", s["flags"])

    def test_gaps_stay_gaps(self):
        s = dv.series(csv_text(30, lambda s: 4.0, straight(), gaps=[(10, 20)]))
        secs = [r[0] for r in s["rows"]]
        self.assertNotIn(15, secs)
        self.assertEqual(s["counts"]["seconds_without_depth"], 10)

    def test_no_gps_and_unpaired_coordinates(self):
        text = "latitude,longtitude,depth,temperature,time\n34.0,,3.1,0.0,1000\n,,3.2,15,1100\n"
        s = dv.series(text)
        self.assertEqual(s["counts"]["unpaired_coordinates"], 1)
        self.assertIn("no_gps", s["flags"])
        self.assertEqual(dv.discover(text)["candidates"], [])

    def test_out_of_order_and_clock_jump_are_flagged(self):
        text = ("latitude,longtitude,depth,temperature,time\n,,3.2,15,5000\n,,3.1,15,1000\n"
                ",,3.3,15,99999999\n")
        self.assertTrue({"timestamps_out_of_order", "suspected_clock_jump"} <= set(dv.series(text)["flags"]))


class TrackTests(unittest.TestCase):
    def test_segments_split_at_gaps_and_jumps(self):
        jump = lambda s: (s * 1.0 + (50 if s >= 40 else 0), 0.0)  # noqa: E731
        s = dv.series(csv_text(60, lambda s: 4.0, jump, gaps=[(20, 25)]))
        segs = {r[4] for r in dv.track(s["rows"])}
        self.assertEqual(len(segs), 3)


class DetectorTests(unittest.TestCase):
    def test_finds_a_depression_on_a_straight_pass(self):
        s = dv.series(csv_text(400, dip(200), straight()))
        found = dv.detect(dv.track(s["rows"]))
        kinds = [c["kind"] for c in found]
        self.assertIn("depression", kinds)
        dep = next(c for c in found if c["kind"] == "depression")
        self.assertLess(abs(dep["at"] - 200), 5)
        self.assertGreater(dep["focus"], 5.5)

    def test_rise_and_flat(self):
        s = dv.series(csv_text(400, dip(150, base=5.0, extra=-3.0), straight()))
        self.assertIn("rise", [c["kind"] for c in dv.detect(dv.track(s["rows"]))])
        s = dv.series(csv_text(300, lambda s: 2.5, straight()))
        self.assertEqual([c["kind"] for c in dv.detect(dv.track(s["rows"]))], ["flat"])

    def test_stationary_boat_yields_nothing(self):
        s = dv.series(csv_text(400, dip(200), lambda s: (0.0, 0.0)))
        self.assertEqual(dv.detect(dv.track(s["rows"])), [])

    def test_never_measures_across_a_gap(self):
        # the dip sits inside a 30 s hole: no window may span it
        s = dv.series(csv_text(400, dip(200), straight(), gaps=[(185, 215)]))
        for c in dv.detect(dv.track(s["rows"])):
            self.assertFalse(c["start"] < 200 < c["stop"])

    def test_api_shape(self):
        out = dv.discover(csv_text(400, dip(200), straight()), scan_id="scan_x", lake_key="custom:1")
        c = next(c for c in out["candidates"] if c["type"] == "depression")
        self.assertEqual(c["id"], f"scan_x:depression:{c['focus_s']}")
        self.assertEqual(c["detector_version"], dv.DETECTOR_VERSION)
        self.assertTrue(c["focus_utc"].endswith("+00:00"))
        self.assertIsNotNone(c["focus_fix"])
        self.assertTrue(c["depth_m"]["smoothed"])


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("DATABASE_URL", "FREE_MODE", "DISCOVERY_ENABLED")}
        os.environ.update(DATABASE_URL="", FREE_MODE="true", DISCOVERY_ENABLED="true")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        from app.services import personal_charts, sonar_uploads as su
        self.su, self.pc = su, personal_charts
        self.tmp = tempfile.TemporaryDirectory()
        d = self.tmp.name
        personal_charts.PersonalChartStore.SQLITE_PATH = os.path.join(d, "pc.sqlite3")
        self._orig_store, self._orig_outline, self._orig_marks = su.SonarScanStore, su.water_outline, dv.MarkStore
        orig_store, orig_marks = su.SonarScanStore, dv.MarkStore

        class TmpStore(orig_store):
            def __init__(self, sqlite_path=None):
                super().__init__(sqlite_path or os.path.join(d, "scans.sqlite3"))

        class TmpMarks(orig_marks):
            def __init__(self, sqlite_path=None):
                super().__init__(sqlite_path or os.path.join(d, "marks.sqlite3"))
        su.SonarScanStore, dv.MarkStore = TmpStore, TmpMarks

        async def outline(lake_key, email):
            return None
        su.water_outline = outline
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "su"):
            self.su.SonarScanStore, self.su.water_outline, dv.MarkStore = (self._orig_store, self._orig_outline,
                                                                           self._orig_marks)
            self.pc.PersonalChartStore.SQLITE_PATH = None
            self.tmp.cleanup()
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def upload(self, email="me@example.com"):
        s = self.client.post("/mobile-auth/depth/scans", json={
            "email": email, "lake_key": "custom:1", "text": csv_text(400, dip(200), straight())}).json()
        self.client.post(f"/mobile-auth/depth/scans/{s['id']}/add", json={"email": email})
        return s["id"]

    def test_switch_off_hides_everything(self):
        sid = self.upload()
        os.environ["DISCOVERY_ENABLED"] = "false"
        self.assertEqual(self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery",
                                         params={"email": "me@example.com"}).status_code, 404)

    def test_review_shortlist_and_privacy(self):
        sid = self.upload()
        d = self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery", params={"email": "me@example.com"}).json()
        cand = next(c for c in d["candidates"] if c["type"] == "depression")
        r = self.client.put("/mobile-auth/depth/discovery/marks", json={
            "email": "me@example.com", "scan_id": sid, "candidate_id": cand["id"], "shortlisted": True})
        self.assertTrue(r.json()["shortlisted"])
        sl = self.client.get("/mobile-auth/depth/discovery/shortlist",
                             params={"email": "me@example.com", "lake_key": "custom:1"}).json()["passes"]
        self.assertEqual(sl[0]["snapshot"]["focus_s"], cand["focus_s"])
        # another angler can't read the scan or its passes
        self.assertEqual(self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery",
                                         params={"email": "other@example.com"}).status_code, 404)
        self.assertEqual(self.client.get(f"/mobile-auth/depth/scans/{sid}/series",
                                         params={"email": "other@example.com"}).status_code, 404)

    def test_decisions_survive_reprocessing(self):
        sid = self.upload()
        d = self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery", params={"email": "me@example.com"}).json()
        cand = d["candidates"][0]
        self.client.put("/mobile-auth/depth/discovery/marks", json={
            "email": "me@example.com", "scan_id": sid, "candidate_id": cand["id"], "shortlisted": True,
            "verified": True})
        orig = dv.DETECTOR_VERSION
        dv.DETECTOR_VERSION = "test-next"
        try:
            d2 = self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery", params={"email": "me@example.com"}).json()
        finally:
            dv.DETECTOR_VERSION = orig
        self.assertEqual(d2["detector_version"], "test-next")
        again = next(c for c in d2["candidates"] if c["id"] == cand["id"])
        self.assertTrue(again["mark"]["verified"] and again["mark"]["shortlisted"])

    def test_series_window(self):
        sid = self.upload()
        s = self.client.get(f"/mobile-auth/depth/scans/{sid}/series",
                            params={"email": "me@example.com", "from_s": 100, "to_s": 110}).json()
        self.assertEqual([r[0] for r in s["rows"]], list(range(100, 111)))
        self.assertEqual(s["zone"], "America/New_York")
        self.assertEqual(s["columns"], ["sec", "depth_m", "temp_c", "lat", "lng"])

    def test_removing_the_scan_removes_its_decisions(self):
        sid = self.upload()
        d = self.client.get(f"/mobile-auth/depth/scans/{sid}/discovery", params={"email": "me@example.com"}).json()
        self.client.put("/mobile-auth/depth/discovery/marks", json={
            "email": "me@example.com", "scan_id": sid, "candidate_id": d["candidates"][0]["id"], "shortlisted": True})
        self.client.delete(f"/mobile-auth/depth/scans/{sid}", params={"email": "me@example.com"})
        self.assertEqual(self.client.get("/mobile-auth/depth/discovery/shortlist",
                                         params={"email": "me@example.com"}).json()["passes"], [])


if __name__ == "__main__":
    unittest.main()
