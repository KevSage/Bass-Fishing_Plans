"""Data export (services/data_export.py, GET /mobile-auth/export)."""

import csv
import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import data_export as dx  # noqa: E402

ME, OTHER = "me@example.com", "other@example.com"
TRACK = [{"ts": 1766300000000 + i * 5000, "lat": 33.66 + i * 1e-4, "lng": -83.60, "acc": 5} for i in range(3)]


def seed(d):
    def db(f):
        return sqlite3.connect(os.path.join(d, f))
    with db("catches.sqlite3") as c:
        c.execute("CREATE TABLE catches (id TEXT, email TEXT, date TEXT, time TEXT, species TEXT, weight REAL, "
                  "lure TEXT, notes TEXT, lake_name TEXT, lat REAL, lng REAL, photo_url TEXT, session_id TEXT, "
                  "lake_key TEXT)")
        c.execute("INSERT INTO catches VALUES ('c1', ?, '2026-12-20', '07:10', 'largemouth', 4.2, 'jig', "
                  "'ledge, \"deep\"', 'Hard Labor Creek Reservoir', 33.66, -83.6, 'https://x/p.jpg', 'S1', 'cat:hl')", (ME,))
        c.execute("INSERT INTO catches VALUES ('c2', ?, '2026-12-21', '08:00', 'spotted', NULL, 'crank', NULL, "
                  "'Fox Lake', 33.9, -83.7, NULL, NULL, NULL)", (ME,))
        c.execute("INSERT INTO catches VALUES ('o1', ?, '2026-12-20', '07:00', 'largemouth', 9, 'x', NULL, "
                  "'Secret Pond', 1, 1, NULL, NULL, NULL)", (OTHER,))
    with db("waypoints.sqlite3") as c:
        c.execute("CREATE TABLE waypoints (id TEXT, email TEXT, name TEXT, lat REAL, lng REAL, category TEXT, "
                  "depth_ft REAL, note TEXT, lake_name TEXT, deleted INTEGER, tags TEXT)")
        c.execute("INSERT INTO waypoints VALUES ('w1', ?, 'Brush <pile> & rock', 33.661, -83.601, 'brush', 14, "
                  "NULL, 'Hard Labor Creek Reservoir', 0, '[\"winter\"]')", (ME,))
        c.execute("INSERT INTO waypoints VALUES ('w2', ?, 'Gone', 33.0, -83.0, NULL, NULL, NULL, NULL, 1, NULL)", (ME,))
    with db("fishing_sessions.sqlite3") as c:
        c.execute("CREATE TABLE fishing_sessions (id TEXT, email TEXT, lake_name TEXT, started_at TEXT, "
                  "recorded_s INTEGER, track TEXT)")
        c.execute("INSERT INTO fishing_sessions VALUES ('S1', ?, 'Hard Labor Creek Reservoir', "
                  "'2026-12-20T11:50:00Z', 3600, ?)", (ME, json.dumps(TRACK)))
    with db("device_tokens.sqlite3") as c:
        c.execute("CREATE TABLE device_tokens (email TEXT, token TEXT, platform TEXT)")
        c.execute("INSERT INTO device_tokens VALUES (?, 'apns-secret-token', 'ios')", (ME,))
    with db("personal_charts.sqlite3") as c:
        c.execute("CREATE TABLE personal_charts (id TEXT, email TEXT, meta TEXT, grid BLOB)")
        c.execute("INSERT INTO personal_charts VALUES ('p1', ?, '{\"lake\": \"HL\"}', ?)", (ME, b"\x00" * 64))


class ExportTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        seed(self.tmp.name)
        self.zip = zipfile.ZipFile(io.BytesIO(dx.build_zip(ME.upper(), data_dir=self.tmp.name)))

    def tearDown(self):
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def read(self, name):
        return self.zip.read(name).decode()

    def test_files_present(self):
        names = set(self.zip.namelist())
        for n in ("README.txt", "catches.csv", "waypoints.gpx", "sessions.gpx", "trips.json",
                  "data/catches.json", "data/waypoints.json", "data/fishing_sessions.json"):
            self.assertIn(n, names)
        self.assertNotIn("data/plan_history.json", names)  # nothing stored: no file

    def test_only_my_rows(self):
        everything = "".join(self.read(n) for n in self.zip.namelist())
        self.assertNotIn("Secret Pond", everything)
        self.assertNotIn(OTHER, everything)

    def test_catches_csv_round_trips(self):
        rows = list(csv.DictReader(io.StringIO(self.read("catches.csv"))))
        self.assertEqual([r["id"] for r in rows], ["c1", "c2"])
        self.assertEqual(rows[0]["notes"], 'ledge, "deep"')
        self.assertEqual(rows[0]["photo_url"], "https://x/p.jpg")
        self.assertNotIn("email", rows[0])

    def test_waypoints_gpx_is_valid_and_skips_deleted(self):
        import xml.etree.ElementTree as ET
        root = ET.fromstring(self.read("waypoints.gpx"))
        ns = {"g": "http://www.topografix.com/GPX/1/1"}
        wpts = root.findall("g:wpt", ns)
        self.assertEqual(len(wpts), 1)
        self.assertEqual(wpts[0].find("g:name", ns).text, "Brush <pile> & rock")
        self.assertIn("14.0 ft", wpts[0].find("g:desc", ns).text)

    def test_session_track_with_times(self):
        import xml.etree.ElementTree as ET
        ns = {"g": "http://www.topografix.com/GPX/1/1"}
        pts = ET.fromstring(self.read("sessions.gpx")).findall(".//g:trkpt", ns)
        self.assertEqual(len(pts), 3)
        self.assertTrue(pts[0].find("g:time", ns).text.endswith("Z"))

    def test_secrets_and_blobs_left_out(self):
        self.assertNotIn("apns-secret-token", self.read("data/device_tokens.json"))
        chart = json.loads(self.read("data/personal_charts.json"))[0]
        self.assertEqual(chart["grid"]["binary_bytes"], 64)
        self.assertEqual(chart["meta"], {"lake": "HL"})  # JSON text is parsed

    def test_trips_built(self):
        trips = json.loads(self.read("trips.json"))
        self.assertEqual({t["kind"] for t in trips}, {"session", "inferred"})


class EndpointTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        os.environ.setdefault("JWT_SECRET", "test-secret-for-unit-tests")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self._orig = dx.build_zip
        self.calls = []
        dx.build_zip = lambda email, data_dir=None: (self.calls.append(email), b"PK-fake")[1]
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "_orig"):
            dx.build_zip = self._orig

    def test_requires_a_real_session(self):
        r = self.client.get("/mobile-auth/export", params={"email": ME})
        self.assertEqual(r.status_code, 401)
        self.assertEqual(self.calls, [])

    def test_signed_in_download(self):
        from app.services import session_tokens
        tok = session_tokens.issue("user_1", ME)
        r = self.client.get("/mobile-auth/export", headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.headers["content-type"], "application/zip")
        self.assertIn("attachment", r.headers["content-disposition"])
        self.assertEqual(self.calls, [ME])

    def test_single_use_download_link(self):
        from app.services import session_tokens
        tok = session_tokens.issue("user_1", ME)
        self.assertEqual(self.client.post("/mobile-auth/export-link").status_code, 401)
        link = self.client.post("/mobile-auth/export-link", headers={"Authorization": f"Bearer {tok}"}).json()
        self.assertTrue(link["path"].startswith("/export/"))
        self.assertEqual(link["expires_in"], 600)
        r = self.client.get(link["path"])                       # no session header: the link is the credential
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.headers["content-type"], "application/zip")
        self.assertEqual(self.client.get(link["path"]).status_code, 410)       # used once
        self.assertEqual(self.client.get("/export/not-a-token").status_code, 410)
        self.assertEqual(self.calls, [ME])


if __name__ == "__main__":
    unittest.main()
