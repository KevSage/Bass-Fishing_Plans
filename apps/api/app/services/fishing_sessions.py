# apps/api/app/services/fishing_sessions.py
"""
Finder sessions: a fishing trip recorded by the app (spec: Clarity_Finder_Spec_v2).

Offline-first: the app creates the session id and every event id, so a session
can start, log catches and end with no reception, then sync later. All writes
are idempotent upserts keyed by those ids: resending is always safe.

  fishing_sessions  one row per trip: identity, times, durations, track
  session_events    append-only, versioned (start, pause, resume, env_snapshot,
                    catch, plan_open, end; unknown future types are stored as-is)
  chart_requests    "please chart this lake" demand (+ notify opt-in)

Durations: elapsed_s (start -> end), recorded_s (time the app was actually
recording location), paused_s. Effort analytics must use recorded_s only.

Identity follows catches: lake_type 'known' | 'custom' | 'usgs' | 'unidentified'.
An unidentified session is re-matched when the angler names the water in Lake
Builder (reresolve_unidentified_sessions, called from catch_reresolve).
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from typing import Any, Dict, List, Optional

MAX_TRACK_POINTS = 20_000          # ~28 h at one point per 5 s
LAKE_TYPES = ("known", "custom", "usgs", "unidentified")

SESSION_COLS = (
    "id", "email", "lake_type", "lake_id", "lake_name", "identity_source", "status",
    "started_at", "ended_at", "elapsed_s", "recorded_s", "paused_s", "distance_m",
    "track", "depth_model", "location_source", "schema_version", "app_version",
    "created_at", "updated_at", "lake_key",
)


class SessionStore:
    def __init__(self) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        ddl = [
            """CREATE TABLE IF NOT EXISTS fishing_sessions (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                lake_type TEXT NOT NULL DEFAULT 'unidentified',
                lake_id TEXT,
                lake_name TEXT,
                identity_source TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                started_at TEXT NOT NULL,
                ended_at TEXT,
                elapsed_s INTEGER,
                recorded_s INTEGER,
                paused_s INTEGER,
                distance_m REAL,
                track TEXT,
                depth_model TEXT,
                location_source TEXT,
                schema_version INTEGER NOT NULL DEFAULT 1,
                app_version TEXT,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS session_events (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                email TEXT NOT NULL,
                type TEXT NOT NULL,
                ts TEXT NOT NULL,
                schema_version INTEGER NOT NULL DEFAULT 1,
                payload TEXT,
                created_at REAL NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS chart_requests (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                lake_type TEXT,
                lake_id TEXT,
                lake_name TEXT,
                lat REAL,
                lng REAL,
                notify INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )""",
            "CREATE INDEX IF NOT EXISTS idx_sessions_email ON fishing_sessions(email)",
            "CREATE INDEX IF NOT EXISTS idx_session_events_session ON session_events(session_id)",
        ]
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                for d in ddl:
                    conn.execute(d)
                conn.execute("ALTER TABLE fishing_sessions ADD COLUMN IF NOT EXISTS lake_key TEXT")
                conn.commit()
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = os.path.join(base, "fishing_sessions.sqlite3")
            with sqlite3.connect(self._path) as conn:
                for d in ddl:
                    conn.execute(d)
                try:
                    conn.execute("ALTER TABLE fishing_sessions ADD COLUMN lake_key TEXT")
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

    def _many(self, sql: str, rows: List[tuple]) -> None:
        if not rows:
            return
        sql = sql.replace("?", self._ph)
        if self._pg:
            with self._connect() as conn:
                with conn.cursor() as cur:
                    cur.executemany(sql, rows)
                conn.commit()
        else:
            with sqlite3.connect(self._path) as conn:
                conn.executemany(sql, rows)

    def _query(self, sql: str, args: tuple = ()) -> List[Dict[str, Any]]:
        sql = sql.replace("?", self._ph)
        if self._pg:
            with self._connect() as conn:
                return [dict(r) for r in conn.execute(sql, args).fetchall()]
        with sqlite3.connect(self._path) as conn:
            conn.row_factory = sqlite3.Row
            return [dict(r) for r in conn.execute(sql, args).fetchall()]

    # -- sessions
    def get(self, session_id: str) -> Optional[Dict[str, Any]]:
        rows = self._query("SELECT * FROM fishing_sessions WHERE id = ?", (session_id,))
        return rows[0] if rows else None

    def upsert(self, email: str, session_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
        """Insert or update a session the caller owns. Fields absent from `data`
        keep their stored value (a header-only update never wipes the track)."""
        existing = self.get(session_id)
        if existing and existing["email"] != email:
            raise PermissionError("session belongs to another account")
        now = time.time()
        row = dict(existing or {"id": session_id, "email": email, "created_at": now,
                                "lake_type": "unidentified", "status": "active", "schema_version": 1})
        for k in SESSION_COLS:
            if k in ("id", "email", "created_at", "updated_at"):
                continue
            if k in data and data[k] is not None:
                row[k] = data[k]
        if "track" in data and data["track"] is not None:
            track = data["track"][:MAX_TRACK_POINTS]
            row["track"] = json.dumps(track, separators=(",", ":"))
        if row.get("lake_type") not in LAKE_TYPES:
            row["lake_type"] = "unidentified"
        row["lake_key"] = session_lake_key(row)
        if not row.get("started_at"):
            raise ValueError("started_at is required")
        row["updated_at"] = now
        cols = list(SESSION_COLS)
        vals = tuple(row.get(c) for c in cols)
        if existing:
            sets = ", ".join(f"{c} = ?" for c in cols if c != "id")
            self._exec(f"UPDATE fishing_sessions SET {sets} WHERE id = ?",
                       tuple(row.get(c) for c in cols if c != "id") + (session_id,))
        else:
            self._exec(f"INSERT INTO fishing_sessions ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", vals)
        return self._public(row)

    def delete(self, email: str, session_id: str) -> bool:
        """Delete a trip the caller owns: its times, track and events. Catches logged on it are
        their own records and stay (build_trips groups them by day and water). Safe to repeat."""
        existing = self.get(session_id)
        if existing and existing["email"] != email:
            raise PermissionError("session belongs to another account")
        self._exec("DELETE FROM session_events WHERE session_id = ? AND email = ?", (session_id, email))
        self._exec("DELETE FROM fishing_sessions WHERE id = ? AND email = ?", (session_id, email))
        return bool(existing)

    def add_events(self, email: str, session_id: str, events: List[Dict[str, Any]]) -> int:
        existing = self.get(session_id)
        if existing and existing["email"] != email:
            raise PermissionError("session belongs to another account")
        now = time.time()
        rows = []
        for e in events:
            if not e.get("id") or not e.get("type") or not e.get("ts"):
                continue
            rows.append((str(e["id"])[:64], session_id, email, str(e["type"])[:40], str(e["ts"])[:40],
                         int(e.get("schema_version") or 1), json.dumps(e.get("payload") or {}), now))
        conflict = "ON CONFLICT (id) DO NOTHING" if self._pg else ""
        verb = "INSERT" if self._pg else "INSERT OR IGNORE"
        self._many(f"{verb} INTO session_events (id, session_id, email, type, ts, schema_version, payload, created_at) "
                   f"VALUES (?,?,?,?,?,?,?,?) {conflict}", rows)
        return len(rows)

    def list(self, email: str, limit: int = 50, include_track: bool = False) -> List[Dict[str, Any]]:
        rows = self._query("SELECT * FROM fishing_sessions WHERE email = ? ORDER BY started_at DESC LIMIT ?",
                           (email, int(limit)))
        return [self._public(r, include_track) for r in rows]

    def events(self, session_id: str) -> List[Dict[str, Any]]:
        rows = self._query("SELECT id, type, ts, schema_version, payload FROM session_events "
                           "WHERE session_id = ? ORDER BY ts", (session_id,))
        for r in rows:
            r["payload"] = json.loads(r["payload"]) if r.get("payload") else {}
        return rows

    def unidentified(self, email: str) -> List[Dict[str, Any]]:
        return self._query("SELECT id, track FROM fishing_sessions WHERE email = ? AND lake_type = 'unidentified'",
                           (email,))

    def set_identity(self, session_id: str, lake_type: str, lake_id: Optional[str], lake_name: Optional[str]) -> None:
        current = self.get(session_id) or {}
        key = session_lake_key({**current, "lake_type": lake_type, "lake_id": lake_id, "lake_name": lake_name})
        self._exec("UPDATE fishing_sessions SET lake_type = ?, lake_id = ?, lake_name = ?, lake_key = ?, "
                   "identity_source = 'named', updated_at = ? WHERE id = ?",
                   (lake_type, lake_id, lake_name, key, time.time(), session_id))

    def set_key(self, session_id: str, lake_key: Optional[str]) -> None:
        self._exec("UPDATE fishing_sessions SET lake_key = ? WHERE id = ?", (lake_key, session_id))

    def rows_for_keying(self, email: str) -> List[Dict[str, Any]]:
        return self._query("SELECT id, lake_type, lake_id, lake_name, track, lake_key FROM fishing_sessions "
                           "WHERE email = ?", (email,))

    @staticmethod
    def _public(row: Dict[str, Any], include_track: bool = True) -> Dict[str, Any]:
        out = {k: row.get(k) for k in SESSION_COLS if k != "email"}
        track = row.get("track")
        if isinstance(track, str):
            try:
                track = json.loads(track)
            except ValueError:
                track = None
        out["track_points"] = len(track) if isinstance(track, list) else 0
        if include_track:
            out["track"] = track
        else:
            out.pop("track", None)
        return out

    # -- chart demand
    def add_chart_request(self, email: str, data: Dict[str, Any]) -> None:
        key = f"{email}|{data.get('lake_type') or ''}|{data.get('lake_id') or data.get('lake_name') or ''}"
        if not (data.get("lake_id") or data.get("lake_name")):
            key += f"|{round(float(data.get('lat') or 0), 3)},{round(float(data.get('lng') or 0), 3)}"
        now = time.time()
        if self._query("SELECT id FROM chart_requests WHERE id = ?", (key,)):
            self._exec("UPDATE chart_requests SET notify = ?, updated_at = ? WHERE id = ?",
                       (1 if data.get("notify") else 0, now, key))
            return
        self._exec("INSERT INTO chart_requests (id, email, lake_type, lake_id, lake_name, lat, lng, notify, "
                   "created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                   (key, email, data.get("lake_type"), data.get("lake_id"), data.get("lake_name"),
                    data.get("lat"), data.get("lng"), 1 if data.get("notify") else 0, now, now))

    def chart_demand(self) -> List[Dict[str, Any]]:
        rows = self._query("SELECT lake_type, lake_id, lake_name, COUNT(*) AS requests, SUM(notify) AS notify, "
                           "MIN(lat) AS lat, MIN(lng) AS lng FROM chart_requests "
                           "GROUP BY lake_type, lake_id, lake_name ORDER BY requests DESC")
        return rows


def session_lake_key(row: Dict[str, Any]) -> Optional[str]:
    """Stable water key for a session (lake_keys.py). A selected catalog lake is
    stored by name with no id, so the track's median point breaks name ties."""
    from app.services.lake_keys import key_for_row
    pt = _representative_point(row.get("track")) or (None, None)
    return key_for_row(row.get("lake_type"), row.get("lake_id"), row.get("lake_name"), pt[0], pt[1])


def _representative_point(track: Any) -> Optional[tuple]:
    """Median fix of the track: robust to a stray first/last point on the road."""
    if isinstance(track, str):
        try:
            track = json.loads(track)
        except ValueError:
            return None
    pts = [p for p in (track or []) if isinstance(p, dict) and p.get("lat") is not None and p.get("lng") is not None]
    if not pts:
        return None
    lats = sorted(float(p["lat"]) for p in pts)
    lngs = sorted(float(p["lng"]) for p in pts)
    return lats[len(lats) // 2], lngs[len(lngs) // 2]


def reresolve_unidentified_sessions(email: str) -> int:
    """Attach unidentified sessions to lakes they now match (after Lake Builder)."""
    from app.services.catch_reresolve import _resolve
    from app.services.custom_lakes import CustomLakeStore

    store = SessionStore()
    custom_store = CustomLakeStore()
    attached = 0
    for s in store.unidentified(email):
        pt = _representative_point(s.get("track"))
        if not pt:
            continue
        match = _resolve(email, pt[0], pt[1], custom_store)
        if match:
            store.set_identity(s["id"], match["lake_type"], match.get("lake_id"), match.get("lake_name"))
            attached += 1
    if attached:
        print(f"[Sessions] {email}: named {attached} unidentified session(s)")
    return attached
