"""Plan history keeps every plan with its window and trip choices (Dec 28 2026)."""

import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class PlanHistoryTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        from app.services.plan_history import PlanHistoryStore
        self.store = PlanHistoryStore(db_path=os.path.join(self.tmp.name, "p.sqlite3"))

    def tearDown(self):
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def test_no_cap_and_no_purge(self):
        for i in range(14):
            self.store.add_plan("a@x.com", f"tok{i}", "Fox Lake", "member", {"temp_low": 40})
        self.assertEqual(len(self.store.get_user_plans("a@x.com")), 14)       # was capped at 10
        self.assertEqual(self.store.count_user_plans("a@x.com"), 14)
        # an old plan is still listed (was hard-deleted after 30 days)
        with self.store._conn() as conn:
            conn.execute("UPDATE plan_history SET generation_date = ? WHERE plan_link_id = 'tok0'",
                         ((datetime.now(timezone.utc) - timedelta(days=90)).isoformat(),))
            conn.commit()
        self.store.add_plan("a@x.com", "tok-new", "Fox Lake", "member", {})
        self.assertIn("tok0", [p["plan_link_id"] for p in self.store.get_user_plans("a@x.com", limit=100)])
        self.assertNotIn("tok0", [p["plan_link_id"] for p in
                                  self.store.get_user_plans("a@x.com", since=datetime.now(timezone.utc) - timedelta(days=7), limit=100)])

    def test_window_and_trip_choices_are_kept(self):
        self.store.add_plan("a@x.com", "t1", "Bull Sluice Lake", "member", {}, lake_key="custom:c1",
                            planned_start="2026-12-29T07:00:00-05:00", planned_end="2026-12-29T11:00:00-05:00",
                            inputs={"access": "kayak", "clarity": "unknown", "mode": "lures", "primary": "jerkbait"})
        p = self.store.get_user_plans("a@x.com")[0]
        self.assertEqual((p["planned_start"], p["planned_end"]), ("2026-12-29T07:00:00-05:00", "2026-12-29T11:00:00-05:00"))
        self.assertEqual(p["inputs"]["access"], "kayak")
        self.assertEqual(p["lake_key"], "custom:c1")

    def test_plans_without_a_window_still_list(self):
        self.store.add_plan("a@x.com", "t0", "Fox Lake", "member", {})
        p = self.store.get_user_plans("a@x.com")[0]
        self.assertIsNone(p["planned_start"])
        self.assertEqual(p["inputs"], {})


if __name__ == "__main__":
    unittest.main()
