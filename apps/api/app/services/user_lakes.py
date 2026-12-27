# apps/api/app/services/user_lakes.py
"""
User favorite lakes storage (for plan rotation).
"""
from __future__ import annotations

import os
import sqlite3
from dataclasses import dataclass
from typing import Optional, List

import psycopg
from psycopg.rows import dict_row


@dataclass(frozen=True)
class FavoriteLake:
    email: str
    lake_id: str
    lake_type: str  # 'known' or 'custom'
    added_at: str
    lake_key: Optional[str] = None  # stable water key (services/lake_keys.py)
    position: Optional[int] = None  # angler's order in My Waters (None = after ordered ones, newest first)
    is_home: bool = False           # the angler's home water (one per account)


# known = catalog lake (lake_id: name or catalog_id), custom = the angler's lake,
# usgs = an official USGS water not in the catalog (lake_id: GNIS id, or NHD id
# for unnamed water).
LAKE_TYPES = ("known", "custom", "usgs")


class UserLakeStore:
    """
    User favorite lakes storage (plan rotation).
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
        print(f"[UserLakeStore] use_pg={self._use_pg}")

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
                CREATE TABLE IF NOT EXISTS user_favorite_lakes (
                    email TEXT NOT NULL,
                    lake_id TEXT NOT NULL,
                    lake_type TEXT NOT NULL,
                    added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (email, lake_id, lake_type)
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_favorite_lakes_email ON user_favorite_lakes(email);"
            )
            conn.execute("ALTER TABLE user_favorite_lakes ADD COLUMN IF NOT EXISTS lake_key TEXT")
            conn.execute("ALTER TABLE user_favorite_lakes ADD COLUMN IF NOT EXISTS position INTEGER")
            conn.execute("ALTER TABLE user_favorite_lakes ADD COLUMN IF NOT EXISTS is_home BOOLEAN DEFAULT FALSE")
            conn.commit()

    def _row_to_favorite(self, row: dict) -> FavoriteLake:
        return FavoriteLake(
            email=row["email"],
            lake_id=row["lake_id"],
            lake_type=row["lake_type"],
            added_at=str(row["added_at"]),
            lake_key=row.get("lake_key"),
            position=row.get("position"),
            is_home=bool(row.get("is_home")),
        )

    # -------------------------
    # SQLite (local fallback)
    # -------------------------
    def _sqlite_path(self) -> str:
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        data_dir = os.path.join(os.path.dirname(base_dir), "data")
        os.makedirs(data_dir, exist_ok=True)
        return os.path.join(data_dir, "user_lakes.sqlite3")

    def _sqlite_conn(self):
        conn = sqlite3.connect(self._sqlite_path())
        conn.row_factory = sqlite3.Row
        return conn

    def _init_sqlite(self) -> None:
        with self._sqlite_conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_favorite_lakes (
                    email TEXT NOT NULL,
                    lake_id TEXT NOT NULL,
                    lake_type TEXT NOT NULL,
                    added_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (email, lake_id, lake_type)
                );
                """
            )
            for ddl in ("ALTER TABLE user_favorite_lakes ADD COLUMN lake_key TEXT",
                        "ALTER TABLE user_favorite_lakes ADD COLUMN position INTEGER",
                        "ALTER TABLE user_favorite_lakes ADD COLUMN is_home INTEGER DEFAULT 0"):
                try:
                    conn.execute(ddl)
                except sqlite3.OperationalError:
                    pass  # already exists
            conn.commit()

    # -------------------------
    # Public API
    # -------------------------
    def add(self, email: str, lake_id: str, lake_type: str,
            lat: Optional[float] = None, lng: Optional[float] = None) -> bool:
        """
        Add a lake to user's favorites.
        Returns True if added, False if already exists.
        """
        email_norm = email.lower().strip()

        if lake_type not in LAKE_TYPES:
            raise ValueError("lake_type must be 'known', 'custom' or 'usgs'")

        if self._use_pg:
            with self._pg_conn() as conn:
                try:
                    conn.execute(
                        """
                        INSERT INTO user_favorite_lakes (email, lake_id, lake_type)
                        VALUES (%s, %s, %s)
                        ON CONFLICT DO NOTHING
                        """,
                        (email_norm, lake_id, lake_type),
                    )
                    conn.commit()
                    self._key_new(email_norm, lake_id, lake_type, lat, lng)
                    return True
                except Exception:
                    return False
        else:
            with self._sqlite_conn() as conn:
                try:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO user_favorite_lakes (email, lake_id, lake_type)
                        VALUES (?, ?, ?)
                        """,
                        (email_norm, lake_id, lake_type),
                    )
                    conn.commit()
                    self._key_new(email_norm, lake_id, lake_type, lat, lng)
                    return True
                except Exception:
                    return False

    def remove(self, email: str, lake_id: str, lake_type: str) -> bool:
        """
        Remove a lake from user's favorites.
        Returns True if removed.
        """
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                result = conn.execute(
                    """
                    DELETE FROM user_favorite_lakes 
                    WHERE email = %s AND lake_id = %s AND lake_type = %s
                    RETURNING lake_id
                    """,
                    (email_norm, lake_id, lake_type),
                ).fetchone()
                conn.commit()
                return result is not None
        else:
            with self._sqlite_conn() as conn:
                cursor = conn.execute(
                    """
                    DELETE FROM user_favorite_lakes 
                    WHERE email = ? AND lake_id = ? AND lake_type = ?
                    """,
                    (email_norm, lake_id, lake_type),
                )
                conn.commit()
                return cursor.rowcount > 0

    def _key_new(self, email, lake_id, lake_type, lat, lng) -> None:
        try:
            from app.services.lake_keys import key_for_row
            self.set_key(email, lake_id, lake_type, key_for_row(lake_type, lake_id, None, lat, lng))
        except Exception as e:  # a missing key is fine; failing the add is not
            print(f"[UserLakeStore] lake_key skipped: {e}")

    def set_key(self, email: str, lake_id: str, lake_type: str, lake_key: Optional[str]) -> None:
        p = "%s" if self._use_pg else "?"
        sql = (f"UPDATE user_favorite_lakes SET lake_key = {p} "
               f"WHERE email = {p} AND lake_id = {p} AND lake_type = {p}")
        args = (lake_key, email.lower().strip(), lake_id, lake_type)
        if self._use_pg:
            with self._pg_conn() as conn:
                conn.execute(sql, args)
                conn.commit()
        else:
            with self._sqlite_conn() as conn:
                conn.execute(sql, args)
                conn.commit()

    def _write(self, sql: str, rows: List[tuple]) -> None:
        p = "%s" if self._use_pg else "?"
        sql = sql.replace("?", p)
        if self._use_pg:
            with self._pg_conn() as conn:
                for args in rows:
                    conn.execute(sql, args)
                conn.commit()
        else:
            with self._sqlite_conn() as conn:
                for args in rows:
                    conn.execute(sql, args)
                conn.commit()

    def set_order(self, email: str, items: List[tuple]) -> int:
        """items: [(lake_id, lake_type), ...] in the angler's order. Waters not
        listed keep no position (shown after, newest first)."""
        email_norm = email.lower().strip()
        self._write("UPDATE user_favorite_lakes SET position = NULL WHERE email = ?", [(email_norm,)])
        self._write("UPDATE user_favorite_lakes SET position = ? WHERE email = ? AND lake_id = ? AND lake_type = ?",
                    [(i, email_norm, lid, lt) for i, (lid, lt) in enumerate(items)])
        return len(items)

    def set_home(self, email: str, lake_id: Optional[str], lake_type: Optional[str]) -> None:
        """Make one saved water the home water (None clears it)."""
        email_norm = email.lower().strip()
        false, true = ("FALSE", "TRUE") if self._use_pg else ("0", "1")
        self._write(f"UPDATE user_favorite_lakes SET is_home = {false} WHERE email = ?", [(email_norm,)])
        if lake_id:
            self._write(f"UPDATE user_favorite_lakes SET is_home = {true} "
                        "WHERE email = ? AND lake_id = ? AND lake_type = ?", [(email_norm, lake_id, lake_type)])

    def list_by_user(self, email: str) -> List[FavoriteLake]:
        """List all favorite lakes for a user."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM user_favorite_lakes 
                    WHERE email = %s 
                    ORDER BY (position IS NULL), position, added_at DESC
                    """,
                    (email_norm,),
                ).fetchall()
        else:
            with self._sqlite_conn() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM user_favorite_lakes 
                    WHERE email = ? 
                    ORDER BY (position IS NULL), position, added_at DESC
                    """,
                    (email_norm,),
                ).fetchall()

        return [self._row_to_favorite(dict(row)) for row in rows]

    def is_favorite(self, email: str, lake_id: str, lake_type: str) -> bool:
        """Check if a lake is in user's favorites."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                row = conn.execute(
                    """
                    SELECT 1 FROM user_favorite_lakes 
                    WHERE email = %s AND lake_id = %s AND lake_type = %s
                    """,
                    (email_norm, lake_id, lake_type),
                ).fetchone()
        else:
            with self._sqlite_conn() as conn:
                row = conn.execute(
                    """
                    SELECT 1 FROM user_favorite_lakes 
                    WHERE email = ? AND lake_id = ? AND lake_type = ?
                    """,
                    (email_norm, lake_id, lake_type),
                ).fetchone()

        return row is not None

    def count_by_user(self, email: str) -> int:
        """Count total favorites for a user."""
        email_norm = email.lower().strip()

        if self._use_pg:
            with self._pg_conn() as conn:
                result = conn.execute(
                    "SELECT COUNT(*) as count FROM user_favorite_lakes WHERE email = %s",
                    (email_norm,),
                ).fetchone()
        else:
            with self._sqlite_conn() as conn:
                result = conn.execute(
                    "SELECT COUNT(*) as count FROM user_favorite_lakes WHERE email = ?",
                    (email_norm,),
                ).fetchone()

        return result["count"] if result else 0