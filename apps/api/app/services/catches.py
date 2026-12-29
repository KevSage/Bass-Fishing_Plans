# apps/api/app/services/catches.py
"""
Catch storage for user fish catches.
"""
from __future__ import annotations

import os
import re
import uuid
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Dict, Optional, List, Tuple

import psycopg
from psycopg.rows import dict_row


# One row per (account, client_id): an app retry of the same save returns the
# first row instead of creating a second catch. Partial: older clients send none.
CLIENT_ID_INDEX = ("CREATE UNIQUE INDEX IF NOT EXISTS idx_catches_client_id "
                   "ON catches(email, client_id) WHERE client_id IS NOT NULL")
_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def clean_client_id(value: Optional[str]) -> Optional[str]:
    """A usable client_id or None (bad values are ignored, never fatal)."""
    if isinstance(value, str) and _CLIENT_ID_RE.match(value.strip()):
        return value.strip()
    return None


@dataclass(frozen=True)
class Catch:
    id: str
    email: str
    date: str
    time: Optional[str]
    species: str
    weight: Optional[float]
    length: Optional[float]
    lure: Optional[str]
    color: Optional[str]
    notes: Optional[str]
    photo_url: Optional[str]
    lat: Optional[float]          # None: no position (GPS off, photo without location); never 0,0
    lng: Optional[float]
    lake_id: Optional[str]
    lake_type: str  # 'known', 'custom', 'unresolved'
    lake_name: Optional[str]
    city: Optional[str]
    state: Optional[str]
    source: str  # 'camera', 'library', 'manual'
    created_at: str
    # ✅ NEW WEATHER FIELDS
    temp: Optional[float]
    wind_speed: Optional[float]
    wind_direction: Optional[str]
    pressure: Optional[float]
    sky_condition: Optional[str]
    # Provenance: 'live' | 'history' | 'backfill' | None (legacy, untrusted).
    # See app/services/catch_weather.py.
    weather_source: Optional[str] = None
    water_temp: Optional[float] = None          # °F, measured only
    water_temp_source: Optional[str] = None     # e.g. 'usgs:02335777'
    # Finder session the catch was logged in (see app/services/fishing_sessions.py).
    # Deliberately no depth here: depth under the angler is not the depth where the
    # fish bit. Position depth at catch time lives in the session track (by timestamp).
    session_id: Optional[str] = None
    # Device UTC offset (minutes east of UTC) at the catch time, sent by app builds
    # that save the local day correctly (Dec 27, 2026+). NULL = saved by an older
    # build, whose evening dates may be a day ahead (services/catch_dates.py).
    utc_offset_min: Optional[int] = None
    # Stable water key (services/lake_keys.py): cat:/custom:/gnis:/nhd:. Kept in
    # step by the server whenever the lake fields or position change.
    lake_key: Optional[str] = None
    # Made by the app when the angler taps Save; a retried save returns the same row.
    client_id: Optional[str] = None
    # Where the position came from: gps | photo | manual | none (Dec 2026; NULL = older rows)
    location_source: Optional[str] = None


def clean_position(lat: Optional[float], lng: Optional[float]) -> Tuple[Optional[float], Optional[float]]:
    """A usable position, or (None, None): missing, half-missing, out of range, or the exact
    0,0 that older app builds saved when they had no location ("Null Island")."""
    try:
        la, ln = (float(lat), float(lng)) if lat is not None and lng is not None else (None, None)
    except (TypeError, ValueError):
        return None, None
    if la is None or ln is None or (la == 0 and ln == 0) or not (-90 <= la <= 90 and -180 <= ln <= 180):
        return None, None
    return la, ln


LOCATION_SOURCES = ("gps", "photo", "manual", "none")


def clean_location_source(source: Optional[str], lat: Optional[float]) -> Optional[str]:
    if lat is None:
        return "none"
    s = (source or "").strip().lower()
    return s if s in LOCATION_SOURCES and s != "none" else None


def location_source_for_update(existing, lat, lng, source) -> Dict[str, Any]:
    """location_source for an edited catch: "none" when the edit has no position; the sent
    source when there is one; "manual" when a position was added to a catch that had none
    (an older app sends no source); otherwise unchanged."""
    lat, _ = clean_position(lat, lng)
    if lat is None:
        return {"location_source": "none"}
    sent = clean_location_source(source, lat)
    if sent:
        return {"location_source": sent}
    if existing is not None and getattr(existing, "lat", None) is None:
        return {"location_source": "manual"}
    return {}


class CatchStore:
    """
    Catch storage.
    - Locally: falls back to SQLite.
    - On Render: uses Postgres via DATABASE_URL.
    """

    def __init__(self) -> None:
        self._pg_url = os.getenv("DATABASE_URL")
        self._use_pg = bool(self._pg_url and self._pg_url.startswith("postgres"))

        if self._use_pg:
            self._init_pg()
        else:
            self._init_sqlite()
        print(f"[CatchStore] use_pg={self._use_pg}")

    # -------------------------
    # Postgres
    # -------------------------
    def _pg_conn(self):
        assert self._pg_url, "DATABASE_URL is required for Postgres mode"
        return psycopg.connect(self._pg_url, row_factory=dict_row)

    def _init_pg(self) -> None:
        with self._pg_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS catches (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL,
                    date DATE NOT NULL,
                    time TIME,
                    species TEXT NOT NULL,
                    weight DECIMAL(5,2),
                    length DECIMAL(5,2),
                    lure TEXT,
                    color TEXT,
                    notes TEXT,
                    photo_url TEXT,
                    lat DECIMAL(9,6),
                    lng DECIMAL(9,6),
                    lake_id TEXT,
                    lake_type TEXT NOT NULL DEFAULT 'unresolved',
                    lake_name TEXT,
                    city TEXT,
                    state TEXT,
                    source TEXT NOT NULL DEFAULT 'manual',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    temp DECIMAL(5,2),
                    wind_speed DECIMAL(5,2),
                    wind_direction TEXT,
                    pressure DECIMAL(6,2),
                    sky_condition TEXT
                );
                """
            )
            for ddl in (
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS weather_source TEXT",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS water_temp DECIMAL(5,2)",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS water_temp_source TEXT",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS session_id TEXT",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS utc_offset_min INTEGER",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS lake_key TEXT",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS client_id TEXT",
                # Catches without a position (Kevin, Dec 28 2026): no more 0,0 stand-ins
                "ALTER TABLE catches ALTER COLUMN lat DROP NOT NULL",
                "ALTER TABLE catches ALTER COLUMN lng DROP NOT NULL",
                "ALTER TABLE catches ADD COLUMN IF NOT EXISTS location_source TEXT",
                CLIENT_ID_INDEX,
            ):
                conn.execute(ddl)
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_catches_email ON catches(email);"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_catches_coords ON catches(lat, lng);"
            )
            conn.commit()

    def _row_to_catch(self, row: dict) -> Catch:
        return Catch(
            id=row["id"],
            email=row["email"],
            date=str(row["date"]),
            time=str(row["time"]) if row["time"] else None,
            species=row["species"],
            weight=float(row["weight"]) if row["weight"] else None,
            length=float(row["length"]) if row["length"] else None,
            lure=row["lure"],
            color=row["color"],
            notes=row["notes"],
            photo_url=row["photo_url"],
            lat=float(row["lat"]) if row["lat"] is not None else None,
            lng=float(row["lng"]) if row["lng"] is not None else None,
            lake_id=row["lake_id"],
            lake_type=row["lake_type"],
            lake_name=row["lake_name"],
            city=row["city"],
            state=row["state"],
            source=row["source"],
            created_at=str(row["created_at"]),
            # ✅ Map new fields safely (handle missing keys for old SQLite files)
            temp=float(row["temp"]) if row.get("temp") is not None else None,
            wind_speed=float(row["wind_speed"]) if row.get("wind_speed") is not None else None,
            wind_direction=row.get("wind_direction"),
            pressure=float(row["pressure"]) if row.get("pressure") is not None else None,
            sky_condition=row.get("sky_condition"),
            weather_source=row.get("weather_source"),
            water_temp=float(row["water_temp"]) if row.get("water_temp") is not None else None,
            water_temp_source=row.get("water_temp_source"),
            session_id=row.get("session_id"),
            utc_offset_min=int(row["utc_offset_min"]) if row.get("utc_offset_min") is not None else None,
            lake_key=row.get("lake_key"),
            client_id=row.get("client_id"),
            location_source=row.get("location_source"),
        )

    # -------------------------
    # SQLite (local fallback)
    # -------------------------
    def _sqlite_path(self) -> str:
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        data_dir = os.path.join(os.path.dirname(base_dir), "data")
        os.makedirs(data_dir, exist_ok=True)
        return os.path.join(data_dir, "catches.sqlite3")

    def _sqlite_conn(self):
        conn = sqlite3.connect(self._sqlite_path())
        conn.row_factory = sqlite3.Row
        return conn

    def _init_sqlite(self) -> None:
        with self._sqlite_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS catches (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL,
                    date TEXT NOT NULL,
                    time TEXT,
                    species TEXT NOT NULL,
                    weight REAL,
                    length REAL,
                    lure TEXT,
                    color TEXT,
                    notes TEXT,
                    photo_url TEXT,
                    lat REAL,
                    lng REAL,
                    lake_id TEXT,
                    lake_type TEXT NOT NULL DEFAULT 'unresolved',
                    lake_name TEXT,
                    city TEXT,
                    state TEXT,
                    source TEXT NOT NULL DEFAULT 'manual',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    temp REAL,
                    wind_speed REAL,
                    wind_direction TEXT,
                    pressure REAL,
                    sky_condition TEXT
                );
                """
            )
            # Older files have NOT NULL positions: SQLite can't drop a constraint, so rebuild once
            cols = {r[1]: r for r in conn.execute("PRAGMA table_info(catches)").fetchall()}
            if cols.get("lat") and cols["lat"][3]:
                ddl = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='catches'").fetchone()[0]
                ddl = re.sub(r"\b(lat|lng)(\s+[A-Za-z]+(?:\([^)]*\))?)\s+NOT\s+NULL", r"\1\2", ddl, flags=re.I)
                ddl = re.sub(r'^\s*CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?"?catches"?', "CREATE TABLE catches_new", ddl, count=1, flags=re.I)
                conn.execute(ddl)
                names = ", ".join(cols)
                conn.execute(f"INSERT INTO catches_new ({names}) SELECT {names} FROM catches")
                conn.execute("DROP TABLE catches")
                conn.execute("ALTER TABLE catches_new RENAME TO catches")
                conn.commit()
            # Safe migration for local SQLite dev if columns missing
            try:
                conn.execute("ALTER TABLE catches ADD COLUMN temp REAL")
                conn.execute("ALTER TABLE catches ADD COLUMN wind_speed REAL")
                conn.execute("ALTER TABLE catches ADD COLUMN wind_direction TEXT")
                conn.execute("ALTER TABLE catches ADD COLUMN pressure REAL")
                conn.execute("ALTER TABLE catches ADD COLUMN sky_condition TEXT")
            except sqlite3.OperationalError:
                pass # Columns already exist
            for ddl in (
                "ALTER TABLE catches ADD COLUMN weather_source TEXT",
                "ALTER TABLE catches ADD COLUMN water_temp REAL",
                "ALTER TABLE catches ADD COLUMN water_temp_source TEXT",
                "ALTER TABLE catches ADD COLUMN session_id TEXT",
                "ALTER TABLE catches ADD COLUMN utc_offset_min INTEGER",
                "ALTER TABLE catches ADD COLUMN lake_key TEXT",
                "ALTER TABLE catches ADD COLUMN client_id TEXT",
                "ALTER TABLE catches ADD COLUMN location_source TEXT",
                CLIENT_ID_INDEX,
            ):
                try:
                    conn.execute(ddl)
                except sqlite3.OperationalError:
                    pass  # already exists
            
            conn.commit()

    # -------------------------
    # Public API
    # -------------------------
    def find_duplicate(
        self,
        email: str,
        date: str,
        lat: float,
        lng: float,
        time: Optional[str] = None,
    ) -> Optional[str]:
        """
        Check if a similar catch already exists.
        Returns the existing catch ID if found, None otherwise.

        A catch is considered duplicate if it has the same:
        - email (user)
        - date
        - time (if provided)
        - lat/lng within ~10 meters (0.0001 degrees)
        """
        email_norm = email.lower().strip()
        lat_tolerance = 0.0001  # ~10 meters
        lng_tolerance = 0.0001

        if self._use_pg:
            with self._pg_conn() as conn:
                if time:
                    row = conn.execute(
                        """
                        SELECT id FROM catches
                        WHERE email = %s
                          AND date = %s
                          AND time = %s
                          AND ABS(lat - %s) < %s
                          AND ABS(lng - %s) < %s
                        LIMIT 1
                        """,
                        (email_norm, date, time, lat, lat_tolerance, lng, lng_tolerance),
                    ).fetchone()
                else:
                    row = conn.execute(
                        """
                        SELECT id FROM catches
                        WHERE email = %s
                          AND date = %s
                          AND time IS NULL
                          AND ABS(lat - %s) < %s
                          AND ABS(lng - %s) < %s
                        LIMIT 1
                        """,
                        (email_norm, date, lat, lat_tolerance, lng, lng_tolerance),
                    ).fetchone()
        else:
            with self._sqlite_conn() as conn:
                if time:
                    row = conn.execute(
                        """
                        SELECT id FROM catches
                        WHERE email = ?
                          AND date = ?
                          AND time = ?
                          AND ABS(lat - ?) < ?
                          AND ABS(lng - ?) < ?
                        LIMIT 1
                        """,
                        (email_norm, date, time, lat, lat_tolerance, lng, lng_tolerance),
                    ).fetchone()
                else:
                    row = conn.execute(
                        """
                        SELECT id FROM catches
                        WHERE email = ?
                          AND date = ?
                          AND time IS NULL
                          AND ABS(lat - ?) < ?
                          AND ABS(lng - ?) < ?
                        LIMIT 1
                        """,
                        (email_norm, date, lat, lat_tolerance, lng, lng_tolerance),
                    ).fetchone()

        if row:
            return row["id"]
        return None

    def create(
        self,
        email: str,
        date: str,
        species: str,
        lat: float,
        lng: float,
        *,
        time: Optional[str] = None,
        weight: Optional[float] = None,
        length: Optional[float] = None,
        lure: Optional[str] = None,
        color: Optional[str] = None,
        notes: Optional[str] = None,
        photo_url: Optional[str] = None,
        lake_id: Optional[str] = None,
        lake_type: str = "unresolved",
        lake_name: Optional[str] = None,
        city: Optional[str] = None,
        state: Optional[str] = None,
        source: str = "manual",
        # ✅ New arguments
        temp: Optional[float] = None,
        wind_speed: Optional[float] = None,
        wind_direction: Optional[str] = None,
        pressure: Optional[float] = None,
        sky_condition: Optional[str] = None,
        weather_source: Optional[str] = None,
        session_id: Optional[str] = None,
        utc_offset_min: Optional[int] = None,
        client_id: Optional[str] = None,
    ) -> str:
        """Create a new catch record. Returns the catch ID (see create_or_get)."""
        return self.create_or_get(
            email, date, species, lat, lng, time=time, weight=weight, length=length, lure=lure,
            color=color, notes=notes, photo_url=photo_url, lake_id=lake_id, lake_type=lake_type,
            lake_name=lake_name, city=city, state=state, source=source, temp=temp,
            wind_speed=wind_speed, wind_direction=wind_direction, pressure=pressure,
            sky_condition=sky_condition, weather_source=weather_source, session_id=session_id,
            utc_offset_min=utc_offset_min, client_id=client_id,
        )[0]

    def find_by_client_id(self, email: str, client_id: str) -> Optional[str]:
        email_norm = email.lower().strip()
        if self._use_pg:
            with self._pg_conn() as conn:
                row = conn.execute("SELECT id FROM catches WHERE email = %s AND client_id = %s LIMIT 1",
                                   (email_norm, client_id)).fetchone()
        else:
            with self._sqlite_conn() as conn:
                row = conn.execute("SELECT id FROM catches WHERE email = ? AND client_id = ? LIMIT 1",
                                   (email_norm, client_id)).fetchone()
        return row["id"] if row else None

    def create_or_get(
        self,
        email: str,
        date: str,
        species: str,
        lat: Optional[float],
        lng: Optional[float],
        *,
        time: Optional[str] = None,
        weight: Optional[float] = None,
        length: Optional[float] = None,
        lure: Optional[str] = None,
        color: Optional[str] = None,
        notes: Optional[str] = None,
        photo_url: Optional[str] = None,
        lake_id: Optional[str] = None,
        lake_type: str = "unresolved",
        lake_name: Optional[str] = None,
        city: Optional[str] = None,
        state: Optional[str] = None,
        source: str = "manual",
        temp: Optional[float] = None,
        wind_speed: Optional[float] = None,
        wind_direction: Optional[str] = None,
        pressure: Optional[float] = None,
        sky_condition: Optional[str] = None,
        weather_source: Optional[str] = None,
        session_id: Optional[str] = None,
        utc_offset_min: Optional[int] = None,
        client_id: Optional[str] = None,
        location_source: Optional[str] = None,
    ) -> Tuple[str, bool]:
        """Create a catch, or return the one this save already created.

        Returns (catch_id, created). With a client_id (one per catch, made by
        the app when the angler taps Save) a retry returns the first row, even
        when two requests race. Two different fish in the same minute and spot
        are both kept. Without one (older builds) the old heuristic applies:
        same user, date, time and position within ~10 m is a duplicate.
        """
        client_id = clean_client_id(client_id)
        email_norm = email.lower().strip()
        lat, lng = clean_position(lat, lng)
        location_source = clean_location_source(location_source, lat)
        # "Hard Labor Creek Reservoir " and "Hard Labor Creek Reservoir" must be one lake
        lake_name = lake_name.strip() if isinstance(lake_name, str) else lake_name
        # Inline base64 photos go to object storage; the row keeps only the URL
        # A signed link sent back by the app becomes the photo's stable name again
        from app.services.storage import canonical_photo_url, externalize_photo
        photo_url = externalize_photo(canonical_photo_url(photo_url))

        # Check for duplicate before creating
        existing_id = (self.find_by_client_id(email_norm, client_id) if client_id
                       else self.find_duplicate(email_norm, date, lat, lng, time) if lat is not None
                       else None)   # no position: only client_id can tell a retry from a new fish
        if existing_id:
            print(f"[CatchStore] Duplicate catch detected, returning existing: {existing_id}")
            return existing_id, False

        catch_id = f"catch_{uuid.uuid4().hex[:12]}"
        try:
            self._insert(catch_id, email_norm, date, time, species, weight, length, lure, color, notes,
                         photo_url, lat, lng, lake_id, lake_type, lake_name, city, state, source, temp,
                         wind_speed, wind_direction, pressure, sky_condition, weather_source, client_id)
        except Exception as e:
            # Lost a race with the same save: the other request's row wins
            winner = self.find_by_client_id(email_norm, client_id) if client_id else None
            if winner:
                print(f"[CatchStore] Concurrent duplicate save, returning existing: {winner}")
                return winner, False
            raise

        if session_id:
            self.update(catch_id, email_norm, session_id=session_id)
        if utc_offset_min is not None:
            self.update(catch_id, email_norm, utc_offset_min=utc_offset_min)
        if location_source:
            self.update(catch_id, email_norm, location_source=location_source)
        self.refresh_lake_key(catch_id, email_norm)
        return catch_id, True

    def _insert(self, catch_id, email_norm, date, time, species, weight, length, lure, color, notes,
                photo_url, lat, lng, lake_id, lake_type, lake_name, city, state, source, temp,
                wind_speed, wind_direction, pressure, sky_condition, weather_source, client_id) -> None:

        if self._use_pg:
            with self._pg_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO catches (
                        id, email, date, time, species, weight, length,
                        lure, color, notes, photo_url, lat, lng,
                        lake_id, lake_type, lake_name, city, state, source,
                        temp, wind_speed, wind_direction, pressure, sky_condition,
                        weather_source, client_id
                    ) VALUES (
                        %s, %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s, %s
                    )
                    """,
                    (
                        catch_id, email_norm, date, time, species, weight, length,
                        lure, color, notes, photo_url, lat, lng,
                        lake_id, lake_type, lake_name, city, state, source,
                        temp, wind_speed, wind_direction, pressure, sky_condition,
                        weather_source if weather_source in ("live", "history", "manual") else None,
                        client_id,
                    ),
                )
                conn.commit()
        else:
            with self._sqlite_conn() as conn:
                conn.execute(
                    """
                    INSERT INTO catches (
                        id, email, date, time, species, weight, length,
                        lure, color, notes, photo_url, lat, lng,
                        lake_id, lake_type, lake_name, city, state, source,
                        temp, wind_speed, wind_direction, pressure, sky_condition,
                        weather_source, client_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        catch_id, email_norm, date, time, species, weight, length,
                        lure, color, notes, photo_url, lat, lng,
                        lake_id, lake_type, lake_name, city, state, source,
                        temp, wind_speed, wind_direction, pressure, sky_condition,
                        weather_source if weather_source in ("live", "history", "manual") else None,
                        client_id,
                    ),
                )
                conn.commit()

    def get(self, catch_id: str, email: str) -> Optional[Catch]:
        """Get a single catch by ID (must belong to user)."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                row = conn.execute(
                    "SELECT * FROM catches WHERE id = %s AND email = %s",
                    (catch_id, email_norm),
                ).fetchone()
        else:
            with self._sqlite_conn() as conn:
                row = conn.execute(
                    "SELECT * FROM catches WHERE id = ? AND email = ?",
                    (catch_id, email_norm),
                ).fetchone()

        if not row:
            return None
        return self._row_to_catch(dict(row))

    MAX_PAGE = 1000   # rows per list call; clients page with offset for more

    def list_by_user(
        self,
        email: str,
        *,
        limit: int = 50,
        offset: int = 0,
        lake_key: Optional[str] = None,
    ) -> List[Catch]:
        """A user's catches, newest first, optionally one water (lake_key).

        Ordered by date, then save time, then id, so pages never overlap or skip
        rows that share a date and timestamp."""
        email_norm = email.lower().strip()
        p = "%s" if self._use_pg else "?"
        where = f"email = {p}" + (f" AND lake_key = {p}" if lake_key else "")
        args: list = [email_norm] + ([lake_key] if lake_key else [])
        sql = (f"SELECT * FROM catches WHERE {where} "
               f"ORDER BY date DESC, created_at DESC, id DESC LIMIT {p} OFFSET {p}")
        args += [max(0, int(limit)), max(0, int(offset))]
        if self._use_pg:
            with self._pg_conn() as conn:
                rows = conn.execute(sql, args).fetchall()
        else:
            with self._sqlite_conn() as conn:
                rows = conn.execute(sql, args).fetchall()
        return [self._row_to_catch(dict(row)) for row in rows]

    def count_by_user(self, email: str, lake_key: Optional[str] = None) -> int:
        """Count a user's catches (optionally one water)."""
        email_norm = email.lower().strip()
        p = "%s" if self._use_pg else "?"
        where = f"email = {p}" + (f" AND lake_key = {p}" if lake_key else "")
        args = [email_norm] + ([lake_key] if lake_key else [])
        if self._use_pg:
            with self._pg_conn() as conn:
                result = conn.execute(f"SELECT COUNT(*) as count FROM catches WHERE {where}", args).fetchone()
        else:
            with self._sqlite_conn() as conn:
                result = conn.execute(f"SELECT COUNT(*) as count FROM catches WHERE {where}", args).fetchone()
        return result["count"] if result else 0

    def counts_by_lake_key(self, email: str) -> dict:
        """{lake_key: catches} for the user's keyed catches."""
        p = "%s" if self._use_pg else "?"
        sql = (f"SELECT lake_key, COUNT(*) AS n FROM catches WHERE email = {p} AND lake_key IS NOT NULL "
               "GROUP BY lake_key")
        if self._use_pg:
            with self._pg_conn() as conn:
                rows = conn.execute(sql, (email.lower().strip(),)).fetchall()
        else:
            with self._sqlite_conn() as conn:
                rows = conn.execute(sql, (email.lower().strip(),)).fetchall()
        return {r["lake_key"]: int(r["n"]) for r in rows}

    def page(self, email: str, limit: int, offset: int, lake_key: Optional[str] = None) -> dict:
        """One page plus paging info, for the list endpoints."""
        limit = max(1, min(int(limit), self.MAX_PAGE))
        offset = max(0, int(offset))
        catches = self.list_by_user(email, limit=limit, offset=offset, lake_key=lake_key)
        total = self.count_by_user(email, lake_key)
        has_more = offset + len(catches) < total
        return {"catches": catches, "total": total, "limit": limit, "offset": offset,
                "has_more": has_more, "next_offset": offset + len(catches) if has_more else None}

    def delete(self, catch_id: str, email: str) -> bool:
        """Delete a catch. Returns True if deleted."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                result = conn.execute(
                    "DELETE FROM catches WHERE id = %s AND email = %s RETURNING id",
                    (catch_id, email_norm),
                ).fetchone()
                conn.commit()
                return result is not None
        else:
            with self._sqlite_conn() as conn:
                cursor = conn.execute(
                    "DELETE FROM catches WHERE id = ? AND email = ?",
                    (catch_id, email_norm),
                )
                conn.commit()
                return cursor.rowcount > 0

    LAKE_FIELDS = ("lake_type", "lake_id", "lake_name", "lat", "lng")

    def update(self, catch_id: str, email: str, **kwargs) -> Optional[Catch]:
        """Update an existing catch; keeps lake_key in step with the lake fields."""
        updated = self._update_fields(catch_id, email, **kwargs)
        if updated and "lake_key" not in kwargs and any(k in kwargs for k in self.LAKE_FIELDS):
            updated = self.refresh_lake_key(catch_id, email, updated) or updated
        return updated

    def refresh_lake_key(self, catch_id: str, email: str, current: Optional[Catch] = None) -> Optional[Catch]:
        """Recompute and store lake_key from the row's lake fields (best effort)."""
        from app.services.lake_keys import key_for_row
        c = current or self.get(catch_id, email)
        if not c:
            return None
        key = key_for_row(c.lake_type, c.lake_id, c.lake_name, c.lat, c.lng)
        if key == c.lake_key:
            return c
        return self._update_fields(catch_id, email, lake_key=key)

    def _update_fields(
        self,
        catch_id: str,
        email: str,
        **kwargs
    ) -> Optional[Catch]:
        """Write the given columns (no derived fields)."""
        email_norm = email.lower().strip()

        # ✅ Add new fields to allowed set
        allowed_fields = {
            "date", "time", "species", "weight", "length", "lure", "color",
            "notes", "photo_url", "lat", "lng", "lake_id", "lake_type",
            "lake_name", "city", "state", "source",
            "temp", "wind_speed", "wind_direction", "pressure", "sky_condition",
            "weather_source", "water_temp", "water_temp_source",
            "session_id", "utc_offset_min", "lake_key", "location_source",
        }
        updates = {k: v for k, v in kwargs.items() if k in allowed_fields}
        if "lat" in updates or "lng" in updates:
            # Never store a half position or the 0,0 stand-in
            cl = clean_position(updates.get("lat"), updates.get("lng")) if ("lat" in updates and "lng" in updates) else None
            if cl is not None:
                updates["lat"], updates["lng"] = cl
        if isinstance(updates.get("lake_name"), str):
            updates["lake_name"] = updates["lake_name"].strip()
        if isinstance(updates.get("photo_url"), str):
            from app.services.storage import canonical_photo_url
            updates["photo_url"] = canonical_photo_url(updates["photo_url"])
        if isinstance(updates.get("photo_url"), str) and updates["photo_url"].startswith("data:image/"):
            from app.services.storage import externalize_photo
            updates["photo_url"] = externalize_photo(updates["photo_url"])

        # Debug: Log what's being updated
        if "lat" in updates or "lng" in updates:
            print(f"[CatchStore.update] Location update: lat={updates.get('lat')}, lng={updates.get('lng')}")

        if not updates:
            return self.get(catch_id, email)

        # Build SQL dynamically
        set_clause = ", ".join([f"{k} = %s" for k in updates.keys()])
        values = list(updates.values())
        values.append(catch_id)
        values.append(email_norm)

        if self._use_pg:
            with self._pg_conn() as conn:
                # RETURNING * to get the updated record back
                row = conn.execute(
                    f"""
                    UPDATE catches 
                    SET {set_clause}
                    WHERE id = %s AND email = %s
                    RETURNING *
                    """,
                    values
                ).fetchone()
                conn.commit()
                if row:
                    return self._row_to_catch(dict(row))
        else:
            # SQLite version
            set_clause_lite = ", ".join([f"{k} = ?" for k in updates.keys()])
            with self._sqlite_conn() as conn:
                conn.execute(
                    f"""
                    UPDATE catches 
                    SET {set_clause_lite}
                    WHERE id = ? AND email = ?
                    """,
                    values
                )
                conn.commit()
                # SQLite update doesn't return data, fetch it again
                return self.get(catch_id, email)
        
        return None
   
    def rename_lake(self, email: str, lake_id: str, new_name: str) -> int:
        """Keep catches in step when a custom lake is renamed (Insights groups by name).
        Returns the number of catches updated."""
        email_norm = email.lower().strip()
        if self._use_pg:
            with self._pg_conn() as conn:
                cur = conn.execute(
                    "UPDATE catches SET lake_name = %s WHERE email = %s AND lake_id = %s AND lake_type = 'custom'",
                    (new_name, email_norm, lake_id),
                )
                return cur.rowcount or 0
        with self._sqlite_conn() as conn:
            cur = conn.execute(
                "UPDATE catches SET lake_name = ? WHERE email = ? AND lake_id = ? AND lake_type = 'custom'",
                (new_name, email_norm, lake_id),
            )
            conn.commit()
            return cur.rowcount or 0

    def list_by_lake(
        self,
        email: str,
        lake_id: str,
        lake_type: str,
    ) -> List[Catch]:
        """List all catches at a specific lake."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM catches 
                    WHERE email = %s AND lake_id = %s AND lake_type = %s
                    ORDER BY date DESC
                    """,
                    (email_norm, lake_id, lake_type),
                ).fetchall()
        else:
            with self._sqlite_conn() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM catches 
                    WHERE email = ? AND lake_id = ? AND lake_type = ?
                    ORDER BY date DESC
                    """,
                    (email_norm, lake_id, lake_type),
                ).fetchall()

        return [self._row_to_catch(dict(row)) for row in rows]