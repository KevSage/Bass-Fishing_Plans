"""Account deletion (services/account_deletion.py, routes/account.py)."""

import asyncio
import os
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services import account_deletion as ad  # noqa: E402

ME, OTHER = "me@example.com", "other@example.com"


def make_tables(data_dir: str, skip=("catch_date_fixes",)):
    """Minimal copies of the real tables (email column + a payload) in temp files."""
    for table, col, filename in ad.TABLES + ad.ANONYMIZE:
        if table in skip:
            continue  # a store that never ran: table absent
        with sqlite3.connect(os.path.join(data_dir, filename)) as conn:
            extra = ", photo_url TEXT" if table == "catches" else ""
            conn.execute(f"CREATE TABLE IF NOT EXISTS {table} ({col} TEXT, note TEXT{extra})")
            for who in (ME, ME, OTHER):
                if table == "catches":
                    conn.execute(f"INSERT INTO {table} ({col}, note, photo_url) VALUES (?, 'x', ?)",
                                 (who, f"https://example.com/{who}.jpg"))
                else:
                    conn.execute(f"INSERT INTO {table} ({col}, note) VALUES (?, 'x')", (who,))


def count(data_dir, table, col, filename, who):
    with sqlite3.connect(os.path.join(data_dir, filename)) as conn:
        return conn.execute(f"SELECT COUNT(*) FROM {table} WHERE {col} = ?", (who,)).fetchone()[0]


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self._db = os.environ.get("DATABASE_URL")
        os.environ["DATABASE_URL"] = ""
        self.tmp = tempfile.TemporaryDirectory()
        make_tables(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()
        if self._db is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = self._db

    def run_delete(self, dry_run):
        return asyncio.run(ad.delete_account(ME.upper(), dry_run=dry_run, data_dir=self.tmp.name,
                                             outside_services=False))

    def test_dry_run_counts_and_changes_nothing(self):
        r = self.run_delete(dry_run=True)
        self.assertEqual(r["rows"]["catches"], 2)
        self.assertEqual(r["rows"]["catch_date_fixes"], 0)  # absent table is skipped
        self.assertEqual(r["photos"], 2)
        self.assertEqual(count(self.tmp.name, "catches", "email", "catches.sqlite3", ME), 2)

    def test_delete_removes_everything_for_me_only(self):
        r = self.run_delete(dry_run=False)
        for table, col, filename in ad.TABLES:
            if table == "catch_date_fixes":
                continue
            self.assertEqual(count(self.tmp.name, table, col, filename, ME), 0, table)
            self.assertEqual(count(self.tmp.name, table, col, filename, OTHER), 1, table)
        self.assertEqual(r["rows"]["subscribers"], 2)

    def test_payment_records_are_anonymized_not_deleted(self):
        self.run_delete(dry_run=False)
        anon = ad.anonymous_id(ME)
        for table, col, filename in ad.ANONYMIZE:
            self.assertEqual(count(self.tmp.name, table, col, filename, ME), 0)
            self.assertEqual(count(self.tmp.name, table, col, filename, anon), 2)
            self.assertEqual(count(self.tmp.name, table, col, filename, OTHER), 1)

    def test_every_owned_table_is_covered(self):
        names = {t for t, _, _ in ad.TABLES}
        for t in ("catches", "waypoints", "fishing_sessions", "session_events", "plan_links", "plan_history",
                  "personal_charts", "user_custom_lakes", "user_favorite_lakes", "device_tokens", "subscribers"):
            self.assertIn(t, names)


class EndpointTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        os.environ.setdefault("JWT_SECRET", "test-secret-for-unit-tests")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.calls = []
        self._orig = ad.delete_account

        async def fake_delete(email, dry_run=True, **kw):
            self.calls.append((email, dry_run))
            return {"apple_subscription_active": True, "apple_note": "cancel in Settings",
                    "steps": {"stripe": {"cancelled": False}}}

        ad.delete_account = fake_delete
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "_orig"):
            ad.delete_account = self._orig

    def test_requires_a_real_session_not_just_an_email(self):
        r = self.client.post("/mobile-auth/delete-account", json={"confirm": "DELETE", "email": ME})
        self.assertEqual(r.status_code, 401)
        self.assertEqual(self.calls, [])

    def test_requires_confirmation(self):
        from app.services import session_tokens
        tok = session_tokens.issue("user_1", ME)
        r = self.client.post("/mobile-auth/delete-account", json={"confirm": "yes"},
                             headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.calls, [])

    def test_deletes_the_signed_in_account(self):
        from app.services import session_tokens
        tok = session_tokens.issue("user_1", ME)
        r = self.client.post("/mobile-auth/delete-account", json={"confirm": "DELETE"},
                             headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.calls, [(ME, False)])
        self.assertTrue(r.json()["apple_subscription_active"])


if __name__ == "__main__":
    unittest.main()
