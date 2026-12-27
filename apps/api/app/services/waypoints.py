# apps/api/app/services/waypoints.py
"""
Private waypoints: places an angler saved (a dock, a laydown, a brush pile, a
spot from a graph). The primary spatial asset; Cast Guide targets are waypoints.

Offline-first, same contract as Finder sessions: the app creates every id, and
sync is an idempotent batch. Beyond sessions, waypoints are edited and deleted,
possibly on two devices, so:

  - Each write carries client_updated_at (ISO time on the phone). The server
    keeps the newest version; an older write is ignored (and reported back).
  - Deletes are tombstones (deleted = 1) so other devices learn about them.
  - Changes are pulled with `since` = the server_time from the previous sync.
  - Imports: (email, source, source_id) identifies a point from a file. A second
    import of the same point updates it instead of creating a duplicate.

Privacy: rows are owner-scoped by email; nothing here is shared. delete_all()
removes an account's waypoints (account deletion).

Depth on a waypoint is optional and always carries its source (e.g. "xplore",
"chart:personal", "manual"). A catch is NOT a waypoint; a catch may reference
one only when the angler picks it.
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

CATEGORIES = ("dock", "laydown", "brush", "grass", "rock", "other")
LAKE_TYPES = ("known", "custom", "usgs", "unidentified")
SOURCES = ("manual", "gps", "import", "track", "catch")
MAX_TAGS = 8
MAX_PER_ACCOUNT = 5000

COLS = (
    "id", "email", "lake_type", "lake_id", "lake_name", "lat", "lng", "name", "category",
    "tags", "note", "source", "source_id", "import_id", "session_id", "depth_ft", "depth_source",
    "observed_at", "client_updated_at", "deleted", "schema_version", "created_at", "updated_at",
    "lake_key",
)
EDITABLE = ("lake_type", "lake_id", "lake_name", "lat", "lng", "name", "category", "tags", "note",
            "source", "source_id", "import_id", "session_id", "depth_ft", "depth_source", "observed_at")


def _lake_key(row: Dict[str, Any]) -> Optional[str]:
    """Stable water key (services/lake_keys.py), computed by the server."""
    from app.services.lake_keys import key_for_row
    return key_for_row(row.get("lake_type"), row.get("lake_id"), row.get("lake_name"), row.get("lat"), row.get("lng"))


class WaypointError(ValueError):
    pass


def _clean(data: Dict[str, Any]) -> Dict[str, Any]:
    """Validate one incoming waypoint. Raises WaypointError with a short reason."""
    out: Dict[str, Any] = {}
    try:
        lat, lng = float(data["lat"]), float(data["lng"])
    except (KeyError, TypeError, ValueError):
        raise WaypointError("lat/lng required")
    if not (math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180):
        raise WaypointError("lat/lng out of range")
    out["lat"], out["lng"] = round(lat, 7), round(lng, 7)
    name = str(data.get("name") or "").strip()[:80]
    out["name"] = name or "Waypoint"
    cat = str(data.get("category") or "other").lower()
    out["category"] = cat if cat in CATEGORIES else "other"
    tags = data.get("tags") or []
    if not isinstance(tags, list):
        tags = []
    seen: List[str] = []
    for t in tags:
        t = str(t).strip().lower()[:24]
        if t and t not in seen:
            seen.append(t)
    out["tags"] = json.dumps(seen[:MAX_TAGS])
    out["note"] = (str(data.get("note") or "")[:2000]) or None
    src = str(data.get("source") or "manual").lower()
    out["source"] = src if src in SOURCES else "manual"
    for k, n in (("source_id", 200), ("import_id", 64), ("session_id", 64), ("lake_id", 120),
                 ("lake_name", 200), ("depth_source", 40), ("observed_at", 40)):
        v = data.get(k)
        out[k] = str(v)[:n] if v not in (None, "") else None
    lt = str(data.get("lake_type") or "unidentified")
    out["lake_type"] = lt if lt in LAKE_TYPES else "unidentified"
    d = data.get("depth_ft")
    if d is not None:
        try:
            d = float(d)
        except (TypeError, ValueError):
            d = None
        if d is not None and not (math.isfinite(d) and 0 < d < 400):
            d = None
    out["depth_ft"] = round(d, 1) if d is not None else None
    if out["depth_ft"] is not None and not out["depth_source"]:
        out["depth_source"] = "manual"
    return out


class WaypointStore:
    def __init__(self, db_path: Optional[str] = None) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if (url and url.startswith("postgres") and not db_path) else None
        ddl = [
            """CREATE TABLE IF NOT EXISTS waypoints (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                lake_type TEXT NOT NULL DEFAULT 'unidentified',
                lake_id TEXT,
                lake_name TEXT,
                lat DOUBLE PRECISION NOT NULL,
                lng DOUBLE PRECISION NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'other',
                tags TEXT,
                note TEXT,
                source TEXT NOT NULL DEFAULT 'manual',
                source_id TEXT,
                import_id TEXT,
                session_id TEXT,
                depth_ft DOUBLE PRECISION,
                depth_source TEXT,
                observed_at TEXT,
                client_updated_at TEXT NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                schema_version INTEGER NOT NULL DEFAULT 1,
                created_at DOUBLE PRECISION NOT NULL,
                updated_at DOUBLE PRECISION NOT NULL
            )""",
            "CREATE INDEX IF NOT EXISTS idx_waypoints_email_updated ON waypoints(email, updated_at)",
            "CREATE INDEX IF NOT EXISTS idx_waypoints_source ON waypoints(email, source, source_id)",
        ]
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                for d in ddl:
                    conn.execute(d)
                conn.execute("ALTER TABLE waypoints ADD COLUMN IF NOT EXISTS lake_key TEXT")
                conn.commit()
            self._ph = "%s"
        else:
            if not db_path:
                base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
                os.makedirs(base, exist_ok=True)
                db_path = os.path.join(base, "waypoints.sqlite3")
            self._path = db_path
            with sqlite3.connect(self._path) as conn:
                for d in ddl:
                    conn.execute(d.replace("DOUBLE PRECISION", "REAL"))
                try:
                    conn.execute("ALTER TABLE waypoints ADD COLUMN lake_key TEXT")
                except sqlite3.OperationalError:
                    pass  # already exists
            self._ph = "?"

    # -- low level
    def _exec(self, sql: str, args: tuple = ()) -> None:
        sql = sql.replace("?", self._ph)
        if self._pg:
            with self._connect() as conn:
                conn.execute(sql, args)
                conn.commit()
        else:
            with sqlite3.connect(self._path) as conn:
                conn.execute(sql, args)

    def _query(self, sql: str, args: tuple = ()) -> List[Dict[str, Any]]:
        sql = sql.replace("?", self._ph)
        if self._pg:
            with self._connect() as conn:
                return [dict(r) for r in conn.execute(sql, args).fetchall()]
        with sqlite3.connect(self._path) as conn:
            conn.row_factory = sqlite3.Row
            return [dict(r) for r in conn.execute(sql, args).fetchall()]

    def _get(self, wid: str) -> Optional[Dict[str, Any]]:
        rows = self._query("SELECT * FROM waypoints WHERE id = ?", (wid,))
        return rows[0] if rows else None

    def _count(self, email: str) -> int:
        r = self._query("SELECT COUNT(*) AS n FROM waypoints WHERE email = ? AND deleted = 0", (email,))
        return int(r[0]["n"]) if r else 0

    # -- writes
    def apply(self, email: str, item: Dict[str, Any], now: Optional[float] = None) -> Tuple[str, Dict[str, Any]]:
        """Apply one client change. Returns (result, row) where result is
        'created' | 'updated' | 'deleted' | 'stale' | 'merged' (import duplicate:
        row is the existing waypoint the client should keep instead)."""
        now = time.time() if now is None else now
        wid = str(item.get("id") or "")
        if not (8 <= len(wid) <= 64) or not all(c.isalnum() or c in "-_" for c in wid):
            raise WaypointError("invalid id")
        cu = str(item.get("client_updated_at") or "")[:40]
        if not cu:
            raise WaypointError("client_updated_at required")
        existing = self._get(wid)
        if existing and existing["email"] != email:
            raise PermissionError("waypoint belongs to another account")

        if item.get("deleted"):
            if not existing:
                # Deleted before it ever synced: keep a tombstone so the id can't come back.
                row = {c: None for c in COLS}
                row.update(id=wid, email=email, lake_type="unidentified", lat=0.0, lng=0.0, name="",
                           category="other", source="manual", client_updated_at=cu, deleted=1,
                           schema_version=1, created_at=now, updated_at=now)
                self._insert(row)
                return "deleted", self._public(row)
            if existing["client_updated_at"] > cu:
                return "stale", self._public(existing)
            self._exec("UPDATE waypoints SET deleted = 1, client_updated_at = ?, updated_at = ? WHERE id = ?",
                       (cu, now, wid))
            existing.update(deleted=1, client_updated_at=cu, updated_at=now)
            return "deleted", self._public(existing)

        clean = _clean(item)
        if existing:
            if existing["deleted"] or existing["client_updated_at"] > cu:
                return "stale", self._public(existing)      # deletes win over older edits
            row = dict(existing)
            row.update(clean, client_updated_at=cu, updated_at=now)
            row["lake_key"] = _lake_key(row)
            written = EDITABLE + ("client_updated_at", "updated_at", "lake_key")
            sets = ", ".join(f"{c} = ?" for c in written)
            self._exec(f"UPDATE waypoints SET {sets} WHERE id = ?",
                       tuple(row[c] for c in written) + (wid,))
            return "updated", self._public(row)

        if clean["source"] == "import" and clean["source_id"]:
            dup = self._query("SELECT * FROM waypoints WHERE email = ? AND source = 'import' AND source_id = ? "
                              "AND deleted = 0 LIMIT 1", (email, clean["source_id"]))
            if dup:
                return "merged", self._public(dup[0])
        if self._count(email) >= MAX_PER_ACCOUNT:
            raise WaypointError("waypoint limit reached")
        row = {c: None for c in COLS}
        row.update(clean, id=wid, email=email, client_updated_at=cu, deleted=0, schema_version=1,
                   created_at=now, updated_at=now)
        row["lake_key"] = _lake_key(row)
        self._insert(row)
        return "created", self._public(row)

    def _insert(self, row: Dict[str, Any]) -> None:
        self._exec(f"INSERT INTO waypoints ({', '.join(COLS)}) VALUES ({', '.join('?' * len(COLS))})",
                   tuple(row.get(c) for c in COLS))

    def sync(self, email: str, items: List[Dict[str, Any]], since: Optional[float],
             resolver: Optional[Callable[[float, float], Optional[Dict[str, Any]]]] = None) -> Dict[str, Any]:
        """Apply a batch, then return every change after `since` (tombstones
        included). The client stores server_time and sends it next time.
        `resolver(lat, lng)` names the lake for new points the phone couldn't."""
        server_time = time.time()
        results = []
        for it in items:
            wid = str(it.get("id") or "")
            try:
                res, row = self.apply(email, it, now=server_time)
                if res == "created" and resolver and not row.get("lake_id"):
                    row = self._attach_lake(row, resolver)
                results.append({"id": wid, "result": res, "waypoint": row})
            except PermissionError:
                results.append({"id": wid, "result": "rejected", "error": "not allowed"})
            except WaypointError as e:
                results.append({"id": wid, "result": "rejected", "error": str(e)})
        if since is None:
            changes = self._query("SELECT * FROM waypoints WHERE email = ? AND deleted = 0 ORDER BY created_at",
                                  (email,))
        else:
            # Strictly before server_time: a write landing during this request
            # is picked up by the next sync instead of being missed.
            changes = self._query("SELECT * FROM waypoints WHERE email = ? AND updated_at > ? AND updated_at <= ? "
                                  "ORDER BY updated_at", (email, float(since), server_time))
        return {"results": results, "changes": [self._public(r) for r in changes], "server_time": server_time}

    def _attach_lake(self, row: Dict[str, Any], resolver) -> Dict[str, Any]:
        try:
            m = resolver(row["lat"], row["lng"])
        except Exception as e:   # naming the lake is a nicety; never fail the sync
            print(f"[Waypoints] lake match failed: {e}")
            return row
        if not m or m.get("lake_type") not in LAKE_TYPES:
            return row
        named = {**row, "lake_type": m["lake_type"], "lake_id": m.get("lake_id"), "lake_name": m.get("lake_name")}
        named["lake_key"] = _lake_key(named)
        self._exec("UPDATE waypoints SET lake_type = ?, lake_id = ?, lake_name = ?, lake_key = ? WHERE id = ?",
                   (named["lake_type"], named["lake_id"], named["lake_name"], named["lake_key"], row["id"]))
        return named

    def set_key(self, wid: str, lake_key: Optional[str]) -> None:
        self._exec("UPDATE waypoints SET lake_key = ? WHERE id = ?", (lake_key, wid))

    def rows_for_keying(self, email: str) -> List[Dict[str, Any]]:
        return self._query("SELECT id, lake_type, lake_id, lake_name, lat, lng, lake_key FROM waypoints "
                           "WHERE email = ? AND deleted = 0", (email,))

    def list(self, email: str, lake_id: Optional[str] = None) -> List[Dict[str, Any]]:
        if lake_id:
            rows = self._query("SELECT * FROM waypoints WHERE email = ? AND deleted = 0 AND lake_id = ? "
                               "ORDER BY created_at", (email, lake_id))
        else:
            rows = self._query("SELECT * FROM waypoints WHERE email = ? AND deleted = 0 ORDER BY created_at", (email,))
        return [self._public(r) for r in rows]

    def delete_all(self, email: str) -> int:
        n = len(self._query("SELECT id FROM waypoints WHERE email = ?", (email,)))
        self._exec("DELETE FROM waypoints WHERE email = ?", (email,))
        return n

    @staticmethod
    def _public(row: Dict[str, Any]) -> Dict[str, Any]:
        out = {k: row.get(k) for k in COLS if k != "email"}
        try:
            out["tags"] = json.loads(row["tags"]) if row.get("tags") else []
        except ValueError:
            out["tags"] = []
        out["deleted"] = bool(row.get("deleted"))
        return out
