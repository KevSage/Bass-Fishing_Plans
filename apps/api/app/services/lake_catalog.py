# apps/api/app/services/lake_catalog.py
"""
Durable storage for the admin-edited known-lake catalog.

Why: the Admin page used to overwrite data/lakes.json on the server's disk.
Render's disk is reset from the repo on every deploy/restart, so admin-added
lakes silently disappeared. On Render we now keep the catalog in Postgres.

- On Render (DATABASE_URL set): single-row table `lake_catalog`.
- Locally (no DATABASE_URL): returns None so callers keep using data/lakes.json.
"""

from __future__ import annotations

import json
import os
from typing import Dict, List, Optional

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


class LakeCatalogStore:
    def __init__(self) -> None:
        self._pg_url = os.getenv("DATABASE_URL")
        self.enabled = bool(self._pg_url and self._pg_url.startswith("postgres"))
        if self.enabled:
            self._init_pg()

    def _pg_conn(self):
        assert self._pg_url, "DATABASE_URL is required for Postgres mode"
        return psycopg.connect(self._pg_url, row_factory=dict_row)

    def _init_pg(self) -> None:
        with self._pg_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS lake_catalog (
                    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
                    lakes JSONB NOT NULL,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )

    def load(self) -> Optional[List[Dict]]:
        """Saved catalog, or None if not using Postgres / nothing saved yet."""
        if not self.enabled:
            # Local development only: a copy of the production catalog written by
            # scripts/sync_dev_lakes.py (data/dev/ is git-ignored). Never used on Render.
            dev = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                               "data", "dev", "lake_catalog.json")
            if os.path.exists(dev):
                import json
                with open(dev) as f:
                    return json.load(f)
        if not self.enabled:
            return None
        with self._pg_conn() as conn:
            row = conn.execute("SELECT lakes FROM lake_catalog WHERE id = 1").fetchone()
        if not row:
            return None
        lakes = row["lakes"]
        if isinstance(lakes, str):  # defensive: driver returned text
            lakes = json.loads(lakes)
        return lakes

    def save(self, lakes: List[Dict]) -> bool:
        """Persist the catalog. Returns False when Postgres isn't configured."""
        if not self.enabled:
            return False
        with self._pg_conn() as conn:
            conn.execute(
                """
                INSERT INTO lake_catalog (id, lakes, updated_at)
                VALUES (1, %s, NOW())
                ON CONFLICT (id) DO UPDATE SET lakes = EXCLUDED.lakes, updated_at = NOW()
                """,
                (Jsonb(lakes),),
            )
        return True
