# apps/api/app/services/catch_media.py
"""
Catch Highlights (Clarity 2.0, March): video clips and extra photos attached to a catch.

A clip is trimmed and compressed on the phone (at most 30 s, 1080p), uploaded straight
to private object storage with a presigned PUT, then confirmed here: the server reads
the MP4's own duration from its header (no ffmpeg) and refuses anything over the limit.
Media never changes the catch it belongs to (time, place, counts). The catch's one
primary photo stays in catches.photo_url; this table holds the clips (kind "video") and the
extra photos (kind "photo", Dec 31 2026: free, up to six photos per catch counting the primary).
One item per catch may be its cover (is_cover); with none, the primary photo leads, else the first
clip's still. The cover never changes the catch itself.

Rules (Kevin, Dec 28 2026): adding a clip is Pro; clips already added stay playable and
in the export if Pro lapses; private, expiring links only; owner-only reads and writes.
The media id is made by the app, so retrying an upload never creates a second clip.
"""

from __future__ import annotations

import re
import struct
import time
from typing import Any, Dict, List, Optional, Tuple

MAX_SECONDS = 30.0
DURATION_SLACK_S = 0.6          # encoders round the last frame; 30.4 s is a 30 s clip
MAX_VIDEO_BYTES = 40 * 1024 * 1024
MAX_POSTER_BYTES = 2 * 1024 * 1024
MAX_PHOTO_BYTES = 10 * 1024 * 1024
MAX_PHOTOS_PER_CATCH = 6         # the primary photo plus extras
MEDIA_ID_RE = re.compile(r"^med_[A-Za-z0-9]{12,40}$")
KINDS = ("video", "photo")


def video_key(media_id: str) -> str:
    return f"media/{media_id}.mp4"


def poster_key(media_id: str) -> str:
    return f"media/{media_id}.jpg"


def photo_key(media_id: str) -> str:
    return f"media/{media_id}.photo.jpg"


def is_jpeg(head: bytes) -> bool:
    return head[:3] == b"\xff\xd8\xff"


# ---------------------------------------------------------------- MP4 duration
def _boxes(buf: bytes, start: int, end: int):
    """(type, payload_start, box_end) for each box in buf[start:end]."""
    i = start
    while i + 8 <= end:
        size, kind = struct.unpack(">I4s", buf[i:i + 8])
        header = 8
        if size == 1:
            if i + 16 > end:
                return
            size = struct.unpack(">Q", buf[i + 8:i + 16])[0]
            header = 16
        elif size == 0:
            size = end - i
        if size < header:
            return
        yield kind.decode("latin-1"), i + header, min(i + size, end), i + size
        i += size


def mvhd_duration(buf: bytes) -> Optional[float]:
    """Movie duration in seconds from the moov/mvhd box found in buf, else None."""
    for kind, p, e, _ in _boxes(buf, 0, len(buf)):
        if kind != "moov":
            continue
        for k2, p2, e2, _ in _boxes(buf, p, e):
            if k2 != "mvhd" or e2 - p2 < 20:
                continue
            version = buf[p2]
            if version == 1:
                if e2 - p2 < 32:
                    return None
                timescale, duration = struct.unpack(">IQ", buf[p2 + 20:p2 + 32])
            else:
                timescale, duration = struct.unpack(">II", buf[p2 + 12:p2 + 20])
            return duration / timescale if timescale else None
    return None


def read_duration(get_range, total_bytes: int) -> Optional[float]:
    """Duration of a stored MP4 using byte ranges only: walk the top-level boxes from the
    start, then fetch moov wherever it is (front for a network-optimised export, end
    otherwise). get_range(start, end_inclusive) -> bytes."""
    pos = 0
    for _ in range(64):                       # an MP4 has a handful of top-level boxes
        if pos + 8 > total_bytes:
            return None
        head = get_range(pos, min(pos + 15, total_bytes - 1))
        if len(head) < 8:
            return None
        size, kind = struct.unpack(">I4s", head[:8])
        if size == 1 and len(head) >= 16:
            size = struct.unpack(">Q", head[8:16])[0]
        elif size == 0:
            size = total_bytes - pos
        if size < 8:
            return None
        if kind == b"moov":
            if size > 8 * 1024 * 1024:
                return None
            return mvhd_duration(get_range(pos, pos + size - 1))
        pos += size
    return None


# ---------------------------------------------------------------- store
class MediaStore:
    DDL = """CREATE TABLE IF NOT EXISTS catch_media (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        catch_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        poster_key TEXT,
        duration_s REAL,
        width INTEGER,
        height INTEGER,
        bytes INTEGER,
        trim_start_s REAL,
        trim_end_s REAL,
        cover_s REAL,
        audio INTEGER NOT NULL DEFAULT 1,
        source_capture_at TEXT,
        featured INTEGER NOT NULL DEFAULT 0,
        is_cover INTEGER NOT NULL DEFAULT 0,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )"""
    COLUMNS = ("id", "email", "catch_id", "kind", "status", "storage_key", "poster_key", "duration_s", "width",
               "height", "bytes", "trim_start_s", "trim_end_s", "cover_s", "audio", "source_capture_at",
               "featured", "is_cover", "created_at", "updated_at")

    def __init__(self, sqlite_path: Optional[str] = None) -> None:
        import os
        import sqlite3
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute(self.DDL)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_catch_media_catch ON catch_media(email, catch_id)")
                conn.execute("ALTER TABLE catch_media ADD COLUMN IF NOT EXISTS is_cover INTEGER NOT NULL DEFAULT 0")
                conn.commit()
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = sqlite_path or os.path.join(base, "catch_media.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(self.DDL)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_catch_media_catch ON catch_media(email, catch_id)")
                cols = {r[1] for r in conn.execute("PRAGMA table_info(catch_media)")}
                if "is_cover" not in cols:
                    conn.execute("ALTER TABLE catch_media ADD COLUMN is_cover INTEGER NOT NULL DEFAULT 0")
            self._ph = "?"

    def _q(self, sql: str, args: tuple = ()) -> List[Dict[str, Any]]:
        import sqlite3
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

    def get(self, email: str, media_id: str) -> Optional[Dict[str, Any]]:
        rows = self._q("SELECT * FROM catch_media WHERE id = ? AND email = ?", (media_id, email.lower().strip()))
        return rows[0] if rows else None

    def exists_for_other(self, email: str, media_id: str) -> bool:
        return bool(self._q("SELECT 1 FROM catch_media WHERE id = ? AND email <> ?", (media_id, email.lower().strip())))

    def create_pending(self, email: str, media_id: str, catch_id: str, kind: str, meta: Dict[str, Any]) -> Dict[str, Any]:
        """New pending clip, or the existing row for this id (a retried upload)."""
        email = email.lower().strip()
        existing = self.get(email, media_id)
        if existing:
            return existing
        now = time.time()
        photo = kind == "photo"
        row = {
            "id": media_id, "email": email, "catch_id": catch_id, "kind": kind, "status": "pending",
            "storage_key": photo_key(media_id) if photo else video_key(media_id),
            "poster_key": None if photo else poster_key(media_id),
            "duration_s": None, "width": meta.get("width"), "height": meta.get("height"), "bytes": None,
            "trim_start_s": meta.get("trim_start_s"), "trim_end_s": meta.get("trim_end_s"),
            "cover_s": meta.get("cover_s"), "audio": 1 if meta.get("audio", True) else 0,
            "source_capture_at": meta.get("source_capture_at"), "featured": 0, "is_cover": 0,
            "created_at": now, "updated_at": now,
        }
        cols = ", ".join(self.COLUMNS)
        self._q(f"INSERT INTO catch_media ({cols}) VALUES ({', '.join('?' for _ in self.COLUMNS)})",
                tuple(row[c] for c in self.COLUMNS))
        return row

    def update(self, email: str, media_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        allowed = {"status", "duration_s", "bytes", "featured", "cover_s", "width", "height", "audio", "is_cover"}
        fields = {k: v for k, v in fields.items() if k in allowed}
        if fields:
            sets = ", ".join(f"{k} = ?" for k in fields) + ", updated_at = ?"
            self._q(f"UPDATE catch_media SET {sets} WHERE id = ? AND email = ?",
                    (*fields.values(), time.time(), media_id, email.lower().strip()))
        return self.get(email, media_id)

    def delete(self, email: str, media_id: str) -> Optional[Dict[str, Any]]:
        row = self.get(email, media_id)
        if row:
            self._q("DELETE FROM catch_media WHERE id = ? AND email = ?", (media_id, email.lower().strip()))
        return row

    def for_catches(self, email: str, catch_ids: List[str], ready_only: bool = True) -> List[Dict[str, Any]]:
        if not catch_ids:
            return []
        out: List[Dict[str, Any]] = []
        for i in range(0, len(catch_ids), 500):
            chunk = catch_ids[i:i + 500]
            marks = ", ".join("?" for _ in chunk)
            sql = f"SELECT * FROM catch_media WHERE email = ? AND catch_id IN ({marks})"
            if ready_only:
                sql += " AND status = 'ready'"
            out += self._q(sql, (email.lower().strip(), *chunk))
        out.sort(key=lambda r: -(r.get("created_at") or 0))
        return out

    def photo_count(self, email: str, catch_id: str) -> int:
        """Extra photos on a catch, counting ones still uploading (not failed ones)."""
        rows = self._q("SELECT COUNT(*) AS n FROM catch_media WHERE email = ? AND catch_id = ? AND kind = 'photo' AND status <> 'failed'",
                       (email.lower().strip(), catch_id))
        return int(rows[0]["n"]) if rows else 0

    def set_cover(self, email: str, catch_id: str, media_id: Optional[str]) -> None:
        """Make one item the catch's cover (None: back to the primary photo)."""
        email = email.lower().strip()
        self._q("UPDATE catch_media SET is_cover = 0 WHERE email = ? AND catch_id = ? AND is_cover <> 0", (email, catch_id))
        if media_id:
            self._q("UPDATE catch_media SET is_cover = 1, updated_at = ? WHERE id = ? AND email = ? AND catch_id = ?",
                    (time.time(), media_id, email, catch_id))

    def all_for(self, email: str) -> List[Dict[str, Any]]:
        return self._q("SELECT * FROM catch_media WHERE email = ?", (email.lower().strip(),))


# ---------------------------------------------------------------- output
def public_item(row: Dict[str, Any], catch: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """What the app gets: private, expiring links; never the email or storage keys."""
    from app.services.storage import signed_key_url
    item = {
        "id": row["id"], "catch_id": row["catch_id"], "kind": row["kind"], "status": row["status"],
        "duration_s": row.get("duration_s"), "width": row.get("width"), "height": row.get("height"),
        "cover_s": row.get("cover_s"), "audio": bool(row.get("audio", 1)), "featured": bool(row.get("featured")),
        "cover": bool(row.get("is_cover")), "source_capture_at": row.get("source_capture_at"), "created_at": row.get("created_at"),
        "url": signed_key_url(row["storage_key"]) if row.get("status") == "ready" else None,
        "poster_url": signed_key_url(row["poster_key"]) if row.get("poster_key") and row.get("status") == "ready" else None,
    }
    if catch:
        item["catch"] = {k: catch.get(k) for k in ("date", "time", "species", "weight", "length", "lure", "lake_name", "lake_key")}
    return item
