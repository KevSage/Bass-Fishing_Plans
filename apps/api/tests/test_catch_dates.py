"""Shifted catch dates (app saved the UTC day with the local time) and shared-plan privacy."""

import os
import sys
import tempfile
import unittest
from unittest import mock
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import catch_dates as cd  # noqa: E402


def catch(date, time, state="GA", lat=33.6, lng=-83.7, created_at=None, cid="c1", source="library",
          weather_source="backfill"):
    return SimpleNamespace(id=cid, date=date, time=time, state=state, lat=lat, lng=lng,
                           created_at=created_at, lake_name="Test Lake", source=source,
                           weather_source=weather_source)


class ZoneTests(unittest.TestCase):
    def test_states(self):
        self.assertEqual(cd.zone_for("GA", 33.6, -83.7), (cd.ET, False))
        self.assertEqual(cd.zone_for("Georgia", 33.6, -83.7), (cd.ET, False))
        self.assertEqual(cd.zone_for("AR", 35.0, -92.4)[0], cd.CT)
        self.assertEqual(cd.zone_for("FL", 30.4, -87.2)[0], cd.CT)   # Pensacola
        self.assertEqual(cd.zone_for("FL", 28.5, -81.4)[0], cd.ET)   # Orlando
        self.assertEqual(cd.zone_for("TX", 31.8, -106.4)[0], cd.MT)  # El Paso

    def test_longitude_fallback(self):
        self.assertEqual(cd.zone_for(None, 33.6, -83.7), (cd.ET, True))
        self.assertEqual(cd.zone_for("", 34.0, -118.2)[0], cd.PT)


class AssessTests(unittest.TestCase):
    def test_evening_catch_is_one_day_ahead(self):
        # 9:00 PM EST on Dec 20 was stored as Dec 21.
        p = cd.assess(catch("2026-12-21", "21:00:00"))
        self.assertEqual((p["proposed_date"], p["status"]), ("2026-12-20", "standard"))

    def test_daytime_and_untimed_catches_untouched(self):
        self.assertIsNone(cd.assess(catch("2026-12-21", "18:59:00")))  # before 7 PM EST
        self.assertIsNone(cd.assess(catch("2026-12-21", "07:30:00")))
        self.assertIsNone(cd.assess(catch("2026-12-21", None)))

    def test_dst_threshold(self):
        # EDT (UTC-4): 7:30 PM in July doesn't cross UTC midnight; 8:30 PM does.
        self.assertIsNone(cd.assess(catch("2026-07-04", "19:30")))
        self.assertEqual(cd.assess(catch("2026-07-05", "20:30"))["proposed_date"], "2026-07-04")

    def test_west_shifts_earlier_in_the_day(self):
        # Pacific (UTC-8 in Dec): 4:30 PM is already the next UTC day.
        p = cd.assess(catch("2026-12-21", "16:30", state="CA", lat=34.0, lng=-118.2))
        self.assertEqual(p["proposed_date"], "2026-12-20")

    def test_edited_rows_flagged_for_review(self):
        # Caught Dec 20 9 PM, saved minutes later (02:05 UTC Dec 21), then edited twice:
        # stored Dec 23. One-day fix (Dec 22) is still after the save day -> review.
        p = cd.assess(catch("2026-12-23", "21:00", created_at="2026-12-21 02:05:00"))
        self.assertEqual(p["status"], "review")
        self.assertEqual(p["proposed_date"], "2026-12-20")

    def test_consistent_created_at_keeps_standard(self):
        p = cd.assess(catch("2026-12-21", "21:00", created_at="2026-12-21 02:05:00"))
        self.assertEqual((p["proposed_date"], p["status"]), ("2026-12-20", "standard"))


class StoreTests(unittest.TestCase):
    """End to end against a throwaway SQLite catches table."""

    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("DATABASE_URL",)}
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services import catches as catches_mod
        self.mod = catches_mod
        self._orig_path = catches_mod.CatchStore._sqlite_path
        catches_mod.CatchStore._sqlite_path = lambda _self: os.path.join(self.tmp.name, "catches.sqlite3")
        self.store = catches_mod.CatchStore()
        self._orig_log = cd.DateFixLog
        log_path = os.path.join(self.tmp.name, "fixes.sqlite3")
        cd.DateFixLog = lambda: self._orig_log(db_path=log_path)
        self.evening = self.store.create("a@x.com", "2026-12-21", "largemouth", 33.6, -83.7, time="21:00",
                                         state="GA", temp=50.0, weather_source="backfill")
        self.typed = self.store.create("a@x.com", "2026-12-22", "largemouth", 33.61, -83.71, time="22:00",
                                       state="GA", temp=40.0, weather_source="manual")
        self.morning = self.store.create("a@x.com", "2026-12-21", "largemouth", 33.62, -83.72, time="08:00",
                                         state="GA")

    def tearDown(self):
        self.mod.CatchStore._sqlite_path = self._orig_path
        cd.DateFixLog = self._orig_log
        self.tmp.cleanup()
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_dry_run_changes_nothing(self):
        r = cd.fix_catch_dates("a@x.com", dry_run=True, apply="standard")
        self.assertEqual((r["shifted"], r["fixed"]), (2, 0))
        self.assertEqual(self.store.get(self.evening, "a@x.com").date, "2026-12-21")

    def test_apply_standard_fixes_dates_and_clears_server_weather(self):
        r = cd.fix_catch_dates("a@x.com", dry_run=False, apply="standard")
        self.assertEqual(r["fixed"], 2)
        ev = self.store.get(self.evening, "a@x.com")
        self.assertEqual((ev.date, ev.weather_source), ("2026-12-20", None))
        typed = self.store.get(self.typed, "a@x.com")
        self.assertEqual((typed.date, typed.weather_source, typed.temp), ("2026-12-21", "manual", 40.0))
        self.assertEqual(self.store.get(self.morning, "a@x.com").date, "2026-12-21")

    def test_apply_ids_only_touches_listed(self):
        r = cd.fix_catch_dates("a@x.com", dry_run=False, apply="ids", catch_ids=[self.typed])
        self.assertEqual(r["fixed"], 1)
        self.assertEqual(self.store.get(self.evening, "a@x.com").date, "2026-12-21")


    def test_rerun_after_apply_changes_nothing(self):
        cd.fix_catch_dates("a@x.com", dry_run=False, apply="standard")
        again = cd.fix_catch_dates("a@x.com", dry_run=False, apply="standard")
        self.assertEqual((again["shifted"], again["fixed"]), (0, 0))
        self.assertEqual(again["skipped"].get("already_fixed"), 2)
        self.assertEqual(self.store.get(self.evening, "a@x.com").date, "2026-12-20")

    def test_old_build_edit_after_fix_is_reassessed(self):
        cd.fix_catch_dates("a@x.com", dry_run=False, apply="standard")
        self.store.update(self.evening, "a@x.com", date="2026-12-21")  # old build re-saved it a day ahead
        r = cd.fix_catch_dates("a@x.com", dry_run=True)
        self.assertEqual([p["catch_id"] for p in r["proposals"]], [self.evening])

    def test_rows_saved_by_fixed_app_are_skipped(self):
        new = self.store.create("a@x.com", "2026-12-24", "largemouth", 33.63, -83.73, time="21:30",
                                state="GA", utc_offset_min=-300)
        r = cd.fix_catch_dates("a@x.com", dry_run=True)
        self.assertNotIn(new, [p["catch_id"] for p in r["proposals"]])
        self.assertEqual(r["skipped"].get("saved_by_fixed_app"), 1)

    def test_old_build_update_clears_the_marker(self):
        new = self.store.create("a@x.com", "2026-12-24", "largemouth", 33.63, -83.73, time="21:30",
                                state="GA", utc_offset_min=-300)
        self.store.update(new, "a@x.com", date="2026-12-25", utc_offset_min=None)
        self.assertIsNone(self.store.get(new, "a@x.com").utc_offset_min)

    def test_mark_records_without_changing(self):
        r = cd.fix_catch_dates("a@x.com", dry_run=False, apply="mark", catch_ids=[self.evening])
        self.assertEqual(r["fixed"], 0)
        self.assertEqual(self.store.get(self.evening, "a@x.com").date, "2026-12-21")
        again = cd.fix_catch_dates("a@x.com", dry_run=True)
        self.assertEqual([p["catch_id"] for p in again["proposals"]], [self.typed])


class PublicPlanTests(unittest.TestCase):
    def test_owner_email_removed_from_shared_plans(self):
        os.environ.setdefault("DATABASE_URL", "")
        try:
            from app.main import public_plan
        except Exception as e:  # main imports stripe/openai etc.; skip if unavailable locally
            self.skipTest(f"app.main not importable here: {e}")
        plan = {"primary": {}, "conditions": {"location_name": "X", "subscriber_email": "a@x.com", "temp_f": 50}}
        out = public_plan(plan)
        self.assertNotIn("subscriber_email", out["conditions"])
        self.assertEqual(out["conditions"]["temp_f"], 50)
        self.assertIn("subscriber_email", plan["conditions"])  # stored copy untouched
        self.assertIs(public_plan({"primary": {}}).get("conditions"), None)
        # waypoint names are private: a shared plan only says how many saved waypoints support a target
        shared = public_plan({"strategy": {"targets": [{"target": "riprap", "evidence": "identified", "waypoints": ["Secret rock pile"]}]}})
        t = shared["strategy"]["targets"][0]
        self.assertEqual((t["waypoints"], t["saved_waypoints"], t["evidence"]), ([], 1, "identified"))
        self.assertNotIn("Secret rock pile", str(shared))

    def test_override_header_no_longer_skips_subscription(self):
        os.environ.setdefault("DATABASE_URL", "")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        if main.FREE_MODE:
            self.skipTest("FREE_MODE on in this environment")
        # An account whose one free plan is used: the old header gets it nothing more
        from types import SimpleNamespace
        used = SimpleNamespace(begin=lambda e: None, status=lambda e: {"state": "used", "token": "t"})
        with mock.patch.object(main, "FreePlanStore", lambda: used), mock.patch.object(main, "is_pro", lambda e: False):
            r = TestClient(main.app).post("/plan/generate", headers={"X-Admin-Override": "true"},
                                          json={"email": "not-a-member@example.com", "latitude": 33.6, "longitude": -83.7,
                                                "location_name": "Test Lake", "access_type": "boat"})
        self.assertEqual(r.status_code, 403)


if __name__ == "__main__":
    unittest.main()
