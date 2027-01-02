# apps/api/app/services/account_deletion.py
"""
Delete an account and everything stored for it (App Store guideline 5.1.1(v)).

Deleted (every row owned by the email):
  catches (+ their photos in R2), custom lakes, saved waters, Finder sessions,
  session events, chart requests, waypoints, personal depth charts and the
  uploaded fishfinder files behind them, depth
  checks, plans (share links stop working) and plan history, daily plan usage,
  push device tokens, notification log, home region, catch-date fix log, and
  the subscriber record.

Kept, with the email replaced by an anonymous id: StoreKit transactions and
Stripe webhook logs (payment records: refunds, disputes and accounting).

Outside services:
  - Stripe: an active web subscription is cancelled now (no further charges).
  - Apple: a subscription bought in the app can only be cancelled by the user in
    iOS Settings; the result says so, and the app must tell them.
  - Clerk: the login (email/password or Apple-linked) is deleted.
  - Sign in with Apple: Apple asks apps to revoke the user's Apple tokens. We
    don't keep Apple refresh tokens, so that call isn't possible yet (follow-up).

Order: the Stripe subscription is cancelled FIRST; if that fails nothing is
deleted (so a person is never left being charged with no account). Then on
Postgres (Render) all table deletes run in ONE transaction: all or nothing.
Photos and Clerk run after the commit and are reported step by step; a failure
there is logged in the result, never silently dropped.
"""

from __future__ import annotations

import hashlib
import os
import sqlite3
from typing import Any, Dict, List, Optional, Tuple

# (table, email column, local SQLite file). Order matters only for readability;
# there are no foreign keys. subscribers last.
TABLES: List[Tuple[str, str, str]] = [
    ("catches", "email", "catches.sqlite3"),
    ("catch_media", "email", "catch_media.sqlite3"),
    ("user_custom_lakes", "email", "custom_lakes.sqlite3"),
    ("user_favorite_lakes", "email", "user_lakes.sqlite3"),
    ("session_events", "email", "fishing_sessions.sqlite3"),
    ("fishing_sessions", "email", "fishing_sessions.sqlite3"),
    ("chart_requests", "email", "fishing_sessions.sqlite3"),
    ("waypoints", "email", "waypoints.sqlite3"),
    ("personal_charts", "email", "personal_charts.sqlite3"),
    ("sonar_scans", "email", "sonar_scans.sqlite3"),
    ("discovery_marks", "email", "discovery_marks.sqlite3"),
    ("depth_checks", "email", "depth_checks.sqlite3"),
    ("plan_links", "email", "plan_links.sqlite3"),
    ("plan_history", "user_email", "plan_history.sqlite3"),
    ("free_plans", "email", "free_plans.sqlite3"),
    ("daily_usage", "email", "rate_limits.sqlite3"),
    ("device_tokens", "email", "device_tokens.sqlite3"),
    ("notification_logs", "email", "notification_logs.sqlite3"),
    ("user_regions", "email", "user_regions.sqlite3"),
    ("catch_date_fixes", "email", "catch_date_fixes.sqlite3"),
    ("subscribers", "email", "subscribers.sqlite3"),
]
ANONYMIZE: List[Tuple[str, str, str]] = [
    ("storekit_transactions", "email", "subscribers.sqlite3"),
    ("stripe_webhook_logs", "email", "subscribers.sqlite3"),
]

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")


def anonymous_id(email: str) -> str:
    return "deleted:" + hashlib.sha256(email.encode()).hexdigest()[:16]


# ---------------------------------------------------------------- database
class _Db:
    """One connection for Postgres; per-file connections for local SQLite."""

    def __init__(self, data_dir: Optional[str] = None):
        url = os.getenv("DATABASE_URL")
        self.pg = url if url and url.startswith("postgres") else None
        self.data_dir = data_dir or DATA_DIR
        self.conn = None
        if self.pg:
            import psycopg
            self.conn = psycopg.connect(self.pg)

    def _sqlite(self, filename: str):
        path = os.path.join(self.data_dir, filename)
        return sqlite3.connect(path) if os.path.exists(path) else None

    def _exists(self, table: str, filename: str) -> bool:
        if self.pg:
            return self.conn.execute("SELECT to_regclass(%s)", (table,)).fetchone()[0] is not None
        conn = self._sqlite(filename)
        if not conn:
            return False
        with conn:
            return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None

    def run(self, table: str, filename: str, sql: str, args: tuple) -> int:
        """Execute and return affected/selected count; 0 if the table doesn't exist."""
        if not self._exists(table, filename):
            return 0
        if self.pg:
            cur = self.conn.execute(sql.replace("?", "%s"), args)
            return cur.fetchone()[0] if sql.lstrip().upper().startswith("SELECT") else cur.rowcount
        conn = self._sqlite(filename)
        with conn:
            cur = conn.execute(sql, args)
            return cur.fetchone()[0] if sql.lstrip().upper().startswith("SELECT") else cur.rowcount

    def select(self, table: str, filename: str, col: str, email: str) -> List[Dict[str, Any]]:
        """Every row the email owns in `table`, as dicts; [] if the table doesn't exist."""
        if not self._exists(table, filename):
            return []
        sql = f"SELECT * FROM {table} WHERE {col} = ?"
        if self.pg:
            cur = self.conn.execute(sql.replace("?", "%s"), (email,))
        else:
            conn = self._sqlite(filename)
            with conn:
                cur = conn.execute(sql, (email,))
        names = [d[0] for d in cur.description]
        return [dict(zip(names, r)) for r in cur.fetchall()]

    def photo_urls(self, email: str) -> List[str]:
        if not self._exists("catches", "catches.sqlite3"):
            return []
        sql = "SELECT photo_url FROM catches WHERE email = ? AND photo_url IS NOT NULL"
        if self.pg:
            rows = self.conn.execute(sql.replace("?", "%s"), (email,)).fetchall()
        else:
            with self._sqlite("catches.sqlite3") as conn:
                rows = conn.execute(sql, (email,)).fetchall()
        return [r[0] for r in rows if r[0]]

    def media_keys(self, email: str) -> List[str]:
        """Storage keys of the account's highlight clips and posters."""
        if not self._exists("catch_media", "catch_media.sqlite3"):
            return []
        rows = self.select("catch_media", "catch_media.sqlite3", "email", email)
        return [str(r[k]) for r in rows for k in ("storage_key", "poster_key")
                if r.get(k) and str(r[k]).startswith("media/")]

    def commit(self):
        if self.conn:
            self.conn.commit()

    def rollback(self):
        if self.conn:
            self.conn.rollback()

    def close(self):
        if self.conn:
            self.conn.close()


# ---------------------------------------------------------------- outside services
def _delete_photos(urls: List[str], extra_keys: Optional[List[str]] = None) -> Dict[str, Any]:
    from app.services.storage import PUBLIC_DOMAIN, StorageService
    keys = [u[len(PUBLIC_DOMAIN) + 1:] for u in urls if u.startswith(PUBLIC_DOMAIN + "/catches/")]
    keys += list(extra_keys or [])   # highlight clips and their posters
    if not keys:
        return {"photos": 0, "ok": True}
    svc = StorageService()
    if not svc.s3:
        return {"photos": len(keys), "ok": False, "error": "storage not configured"}
    deleted, errors = 0, []
    for i in range(0, len(keys), 1000):
        batch = keys[i:i + 1000]
        resp = svc.s3.delete_objects(Bucket=svc.bucket_name,
                                     Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True})
        errors += [e.get("Key") for e in resp.get("Errors") or []]
        deleted += len(batch) - len(resp.get("Errors") or [])
    return {"photos": deleted, "ok": not errors, "failed_keys": errors[:20]}


def _cancel_stripe(subscription_id: Optional[str]) -> Dict[str, Any]:
    if not subscription_id:
        return {"cancelled": False, "reason": "no web subscription"}
    import stripe
    from app.services.stripe_billing import init_stripe
    init_stripe()
    sub = stripe.Subscription.retrieve(subscription_id)
    if sub.get("status") in ("canceled", "incomplete_expired"):
        return {"cancelled": False, "reason": f"already {sub.get('status')}"}
    stripe.Subscription.cancel(subscription_id)
    return {"cancelled": True}


async def _delete_clerk_users(email: str) -> Dict[str, Any]:
    import httpx
    key = os.getenv("CLERK_SECRET_KEY")
    if not key:
        return {"deleted": 0, "ok": False, "error": "CLERK_SECRET_KEY not set"}
    headers = {"Authorization": f"Bearer {key}"}
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.get("https://api.clerk.com/v1/users", params={"email_address": email}, headers=headers)
        r.raise_for_status()
        ids = [u["id"] for u in r.json() if u.get("id")]
        for uid in ids:
            d = await client.delete(f"https://api.clerk.com/v1/users/{uid}", headers=headers)
            if d.status_code not in (200, 404):
                return {"deleted": ids.index(uid), "ok": False, "error": f"Clerk HTTP {d.status_code}"}
    return {"deleted": len(ids), "ok": True}


# ---------------------------------------------------------------- main
def _subscription_facts(email: str) -> Dict[str, Any]:
    from app.services.subscribers import SubscriberStore
    store = SubscriberStore()
    s = store.get(email)
    if not s:
        return {"stripe_subscription_id": None, "apple_active": False}
    apple = store.get_apple_subscription_status(email) if s.entitlement_source == "apple" else {}
    return {"stripe_subscription_id": s.stripe_subscription_id,
            "apple_active": bool(apple.get("is_member"))}


async def delete_account(email: str, dry_run: bool = True, data_dir: Optional[str] = None,
                         outside_services: bool = True) -> Dict[str, Any]:
    """Count (dry_run) or delete everything stored for `email`."""
    email = email.lower().strip()
    if not email:
        raise ValueError("email required")
    facts = _subscription_facts(email) if outside_services else {"stripe_subscription_id": None, "apple_active": False}
    steps: Dict[str, Any] = {}
    if not dry_run and outside_services:
        try:
            steps["stripe"] = _cancel_stripe(facts["stripe_subscription_id"])
        except Exception as e:
            raise RuntimeError(f"Couldn't cancel the web subscription, nothing was deleted: {e}") from e
    db = _Db(data_dir)
    rows: Dict[str, int] = {}
    try:
        photos = db.photo_urls(email)
        media = db.media_keys(email)
        if dry_run:
            for table, col, f in TABLES + ANONYMIZE:
                rows[table] = db.run(table, f, f"SELECT COUNT(*) FROM {table} WHERE {col} = ?", (email,))
        else:
            for table, col, f in TABLES:
                rows[table] = db.run(table, f, f"DELETE FROM {table} WHERE {col} = ?", (email,))
            anon = anonymous_id(email)
            for table, col, f in ANONYMIZE:
                rows[table + " (anonymized)"] = db.run(table, f, f"UPDATE {table} SET {col} = ? WHERE {col} = ?",
                                                      (anon, email))
            db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

    result: Dict[str, Any] = {
        "email": email, "dry_run": dry_run, "rows": rows, "photos": len(photos),
        "apple_subscription_active": facts["apple_active"],
        "apple_note": ("Cancel the Clarity Pro subscription in iOS Settings > Apple ID > Subscriptions; "
                       "deleting the account doesn't stop Apple billing.") if facts["apple_active"] else None,
        "has_web_subscription": bool(facts["stripe_subscription_id"]),
    }
    if dry_run or not outside_services:
        return result

    try:
        steps["photos"] = _delete_photos(photos, media)
    except Exception as e:
        steps["photos"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    try:
        steps["clerk"] = await _delete_clerk_users(email)
    except Exception as e:
        steps["clerk"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    result["steps"] = steps
    print(f"[AccountDeletion] {anonymous_id(email)} rows={sum(rows.values())} steps={steps}")
    return result
