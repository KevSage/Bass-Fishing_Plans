# apps/api/app/services/free_plan.py
"""
The one complete plan every account gets free (Kevin, Jan 2 2027).

A claim is taken before the plan is built and settled after:
  (none)    the free plan is available
  building  a build is running; a second request is turned away, not charged
  used      a plan was saved; the claim keeps its token, so an angler whose phone lost the
            answer gets that same plan back instead of an offer to buy
A build that fails releases the claim. One that never reports back (server restart) lapses
after STALE_S. Plans built while Pro, or while FREE_MODE is on, never touch this.
"""

from __future__ import annotations

import os
import secrets
import sqlite3
import time
from typing import Any, Dict, Optional

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:
    psycopg = None

STALE_S = 5 * 60
_CREATE = """CREATE TABLE IF NOT EXISTS free_plans (
    email TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    claim TEXT NOT NULL,
    token TEXT,
    updated_at BIGINT NOT NULL
)"""


class FreePlanStore:
    def __init__(self, path: str = "data/free_plans.sqlite3"):
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        self.path = path
        if not self._pg:
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with self._conn() as conn:
            conn.execute(_CREATE)
            conn.commit()

    def _conn(self):
        if self._pg:
            return psycopg.connect(self._pg, row_factory=dict_row)
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        return conn

    def _run(self, sql: str, args: tuple):
        """(changed rows, first row or None), committed."""
        with self._conn() as conn:
            cur = conn.execute(sql.replace("?", "%s") if self._pg else sql, args)
            row = cur.fetchone() if sql.lstrip().upper().startswith("SELECT") else None
            n = cur.rowcount
            conn.commit()
            return n, row

    def status(self, email: str) -> Dict[str, Any]:
        """{"state": available | building | used, "token": the plan's, once used}"""
        _, row = self._run("SELECT state, token, updated_at FROM free_plans WHERE email = ?", (_norm(email),))
        if not row or (row["state"] == "building" and row["updated_at"] < time.time() - STALE_S):
            return {"state": "available", "token": None}
        return {"state": row["state"], "token": row["token"]}

    def begin(self, email: str) -> Optional[str]:
        """Claim the free plan. Returns the claim id, or None when it's used or being built.
        One statement, so two requests at once can't both win."""
        claim, now = secrets.token_hex(8), int(time.time())
        n, _ = self._run(
            """INSERT INTO free_plans (email, state, claim, token, updated_at) VALUES (?, 'building', ?, NULL, ?)
               ON CONFLICT (email) DO UPDATE SET claim = excluded.claim, updated_at = excluded.updated_at
               WHERE free_plans.state = 'building' AND free_plans.updated_at < ?""",
            (_norm(email), claim, now, now - STALE_S))
        return claim if n else None

    def finish(self, email: str, claim: str, token: str) -> None:
        self._run("UPDATE free_plans SET state = 'used', token = ?, updated_at = ? WHERE email = ? AND claim = ?",
                  (token, int(time.time()), _norm(email), claim))

    def release(self, email: str, claim: str) -> None:
        self._run("DELETE FROM free_plans WHERE email = ? AND claim = ? AND state = 'building'", (_norm(email), claim))


def _norm(email: str) -> str:
    return email.lower().strip()


def status_for(email: str) -> Dict[str, Any]:
    """For the account status. Never fails it: the plan route decides for real."""
    try:
        return FreePlanStore().status(email)
    except Exception as e:
        print(f"[free plan] status failed: {e}")
        return {"state": "available", "token": None}
