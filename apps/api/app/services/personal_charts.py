# apps/api/app/services/personal_charts.py
"""
Personal depth charts: a user's own sonar scans turned into a private chart.

Same grid contract as public depth maps (app/services/depth_maps.py) so the app
reuses its depth engine, map layers and Finder unchanged, with two differences:

  - Private: listed and served only to the owner (routes under /mobile-auth).
  - No gauge: depths are as of the scan. The grid stores bottom elevation
    RELATIVE TO THE SCAN-DAY WATER SURFACE (always negative) and the level is
    fixed at 0 ("scan_day"), so depth = 0 - bottom = depth at scan time. The UI
    says "depths as of <scan date>".
  - Confidence per cell: 3 measured, 2 within 8 m of a measured cell, 1 estimated
    8-20 m away, 0 none. Shown, never hidden (measured vs inferred).

Grid: uint16 LE, row 0 = north, value = (elevation_m - elev_offset_m) * elev_scale,
65535 = no data. Confidence: one uint8 per cell, same order. Both stored gzipped.

Created by the in-app fishfinder upload (services/sonar_uploads.py: one chart
per lake, rebuilt from all of the angler's scans, version bumped on each
rebuild) or by the admin import.
"""

from __future__ import annotations

import gzip
import json
import os
import sqlite3
import time
import uuid
from typing import Any, Dict, List, Optional

META_FIELDS = ("lake_gnis_id", "lake_name", "width", "height", "cell_m", "elev_offset_m", "elev_scale",
               "corners", "bbox", "scan_date", "source", "soundings", "coverage", "validation",
               "scans", "qc")


class PersonalChartStore:
    SQLITE_PATH: Optional[str] = None     # tests point local storage elsewhere
    DDL = """CREATE TABLE IF NOT EXISTS personal_charts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        meta TEXT NOT NULL,
        grid {blob} NOT NULL,
        conf {blob} NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )"""

    def __init__(self) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute(self.DDL.format(blob="BYTEA"))
                conn.execute("CREATE INDEX IF NOT EXISTS idx_personal_charts_email ON personal_charts(email)")
                conn.execute("ALTER TABLE personal_charts ADD COLUMN IF NOT EXISTS lake_key TEXT")
                conn.commit()
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = self.SQLITE_PATH or os.path.join(base, "personal_charts.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(self.DDL.format(blob="BLOB"))
                try:
                    conn.execute("ALTER TABLE personal_charts ADD COLUMN lake_key TEXT")
                except sqlite3.OperationalError:
                    pass  # already there
            self._ph = "?"

    def _q(self, sql: str, args: tuple = ()) -> List[Dict[str, Any]]:
        sql = sql.replace("?", self._ph)
        if self._pg:
            with self._connect() as conn:
                cur = conn.execute(sql, args)
                rows = [dict(r) for r in cur.fetchall()] if cur.description else []
                conn.commit()
                return rows
        with sqlite3.connect(self._path) as conn:
            conn.row_factory = sqlite3.Row
            cur = conn.execute(sql, args)
            return [dict(r) for r in cur.fetchall()] if cur.description else []

    @staticmethod
    def _check(meta: Dict[str, Any], grid: bytes, conf: bytes) -> None:
        w, h = int(meta["width"]), int(meta["height"])
        if len(grid) != w * h * 2 or len(conf) != w * h:
            raise ValueError("grid/confidence size doesn't match width x height")

    def create(self, email: str, meta: Dict[str, Any], grid: bytes, conf: bytes,
               lake_key: Optional[str] = None) -> str:
        self._check(meta, grid, conf)
        cid = "pc_" + uuid.uuid4().hex[:12]
        now = time.time()
        clean = {k: meta.get(k) for k in META_FIELDS}
        self._q("INSERT INTO personal_charts (id, email, meta, grid, conf, version, created_at, updated_at, lake_key) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (cid, email.lower().strip(), json.dumps(clean), gzip.compress(grid, 9, mtime=0),
                 gzip.compress(conf, 9, mtime=0), 1, now, now, lake_key))
        return cid

    def replace(self, email: str, chart_id: str, meta: Dict[str, Any], grid: bytes, conf: bytes) -> int:
        """Swap in a rebuilt chart (same id, version + 1, so the app refetches). Returns the new version."""
        self._check(meta, grid, conf)
        clean = {k: meta.get(k) for k in META_FIELDS}
        self._q("UPDATE personal_charts SET meta = ?, grid = ?, conf = ?, version = version + 1, updated_at = ? "
                "WHERE id = ? AND email = ?",
                (json.dumps(clean), gzip.compress(grid, 9, mtime=0), gzip.compress(conf, 9, mtime=0), time.time(),
                 chart_id, email.lower().strip()))
        rows = self._q("SELECT version FROM personal_charts WHERE id = ? AND email = ?", (chart_id, email.lower().strip()))
        return int(rows[0]["version"]) if rows else 0

    def find_by_lake(self, email: str, lake_key: str) -> Optional[Dict[str, Any]]:
        """This lake's upload-built chart: {id, version, coverage, scan_hashes}. Charts made by
        the admin import (no lake_key) are never returned, so a rebuild can't overwrite scans
        that only exist inside them."""
        rows = self._q("SELECT id, meta, version FROM personal_charts WHERE email = ? AND lake_key = ? "
                       "ORDER BY created_at DESC", (email.lower().strip(), lake_key))
        if not rows:
            return None
        m = json.loads(rows[0]["meta"]) if isinstance(rows[0]["meta"], str) else rows[0]["meta"]
        return {"id": rows[0]["id"], "version": int(rows[0]["version"] or 1), "coverage": m.get("coverage"),
                "scan_hashes": [s.get("file_sha256") for s in m.get("scans") or []]}

    def list(self, email: str) -> List[Dict[str, Any]]:
        rows = self._q("SELECT id, meta, version, created_at FROM personal_charts WHERE email = ? ORDER BY created_at DESC",
                       (email.lower().strip(),))
        return [public(r) for r in rows]

    def blob(self, email: str, chart_id: str, kind: str) -> Optional[bytes]:
        col = "grid" if kind == "grid" else "conf"
        rows = self._q(f"SELECT {col} FROM personal_charts WHERE id = ? AND email = ?", (chart_id, email.lower().strip()))
        if not rows:
            return None
        b = rows[0][col]
        return bytes(b) if not isinstance(b, bytes) else b   # gzipped

    def delete(self, email: str, chart_id: str) -> bool:
        before = len(self._q("SELECT id FROM personal_charts WHERE id = ? AND email = ?", (chart_id, email.lower().strip())))
        self._q("DELETE FROM personal_charts WHERE id = ? AND email = ?", (chart_id, email.lower().strip()))
        return before > 0


def public(row: Dict[str, Any]) -> Dict[str, Any]:
    """Chart metadata in the same shape the app uses for public depth lakes."""
    m = json.loads(row["meta"]) if isinstance(row["meta"], str) else row["meta"]
    scan = m.get("scan_date") or ""
    return {
        "id": row["id"],
        "gnis_id": m.get("lake_gnis_id"),
        "name": m.get("lake_name") or "My chart",
        "personal": True,
        "level_mode": "scan_day",
        "grid_version": int(row.get("version") or 1),
        "width": m["width"], "height": m["height"], "cell_m": m["cell_m"],
        "elev_offset_m": m["elev_offset_m"], "elev_scale": m["elev_scale"],
        "corners": m["corners"], "bbox": m["bbox"],
        "has_confidence": True,
        "scan_date": scan,
        "survey": f"Your {m.get('source') or 'sonar'} scan" + (f" · {scan}" if scan else ""),
        "source": m.get("source"),
        "soundings": m.get("soundings"),
        "coverage": m.get("coverage"),
        "validation": m.get("validation"),
        "survey_level_ft": 0.0,
        "gauge_site": None,
        "model_version": f"{row['id']}:v{int(row.get('version') or 1)}",
        "resolution_m": m["cell_m"],
        "citation": "Private to you",
    }
