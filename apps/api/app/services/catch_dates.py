# apps/api/app/services/catch_dates.py
"""
Find catches saved on the wrong day, and propose the right one.

From Jan 21, 2026 until this fix, the app saved a catch's DATE as the UTC day
but its TIME as the angler's local clock. Any catch whose local time is late
enough that UTC has already rolled over (about 7 PM EST / 8 PM EDT in the East,
earlier further west) was stored one day ahead. Worse, every edit-and-save of
such a catch re-applied the shift, moving it one more day each time.

What can be known from a row (no history is stored):
  - Whether the row is affected at all: with its zone, a local time t is
    affected iff the UTC date of (D - 1, t) equals the stored date D.
    Morning/afternoon catches are never affected, edited or not.
  - The minimum correction is one day. Rows edited N times are N + 1 days
    ahead, which we can't see, EXCEPT when the result is impossible: a catch
    can't happen after the moment it was saved (created_at). Those rows are
    flagged "review" with the latest possible date.

The time zone comes from the catch's state (longitude splits for split states),
else a longitude band. Outside the US it is approximate and flagged.

Safe to re-run: a catch is skipped when
  - it was saved by a fixed app build (catches.utc_offset_min is set), or
  - this tool already corrected it and its date hasn't changed since
    (table catch_date_fixes). If an older build edits it again, it is
    re-assessed.

Nothing changes unless dry_run is false. Applying also clears server-filled
weather and water temp (it was fetched for the wrong day) so the weather
backfill refetches it; weather the angler typed (weather_source='manual') is kept.
"""

from __future__ import annotations

from datetime import date as Date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple
from zoneinfo import ZoneInfo
import os
import sqlite3
import time as _time

ET, CT, MT, PT = "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"

STATE_ZONES = {
    **{s: ET for s in ("CT", "DE", "DC", "GA", "ME", "MD", "MA", "NH", "NJ", "NY", "NC", "OH",
                       "PA", "RI", "SC", "VT", "VA", "WV", "MI")},
    **{s: CT for s in ("AL", "AR", "IL", "IA", "LA", "MN", "MS", "MO", "OK", "WI")},
    **{s: MT for s in ("CO", "MT", "NM", "UT", "WY")},
    **{s: PT for s in ("CA", "NV", "WA")},
    "AZ": "America/Phoenix", "HI": "Pacific/Honolulu", "AK": "America/Anchorage",
}

# Split states: (longitude west of which the second zone applies, east zone, west zone).
# Approximate lines; good enough for the evening-threshold test (flagged "approx").
SPLIT_STATES = {
    "FL": (-85.0, ET, CT),    # panhandle west of the Apalachicola
    "TN": (-85.6, ET, CT),
    "KY": (-86.0, ET, CT),
    "IN": (-86.8, ET, CT),    # NW and SW corners
    "TX": (-104.9, CT, MT),   # El Paso
    "KS": (-101.5, CT, MT),
    "NE": (-101.0, CT, MT),
    "SD": (-100.5, CT, MT),
    "ND": (-101.0, CT, MT),
    "ID": (-115.0, MT, PT),   # Idaho north of the Salmon River (rough)
    "OR": (-117.3, PT, MT),   # Malheur county is Mountain (east side)
}

STATE_NAMES = {
    "georgia": "GA", "florida": "FL", "alabama": "AL", "south carolina": "SC", "north carolina": "NC",
    "tennessee": "TN", "texas": "TX", "arkansas": "AR", "virginia": "VA", "kentucky": "KY",
    "ohio": "OH", "new york": "NY", "mississippi": "MS", "louisiana": "LA", "oklahoma": "OK",
    "missouri": "MO", "indiana": "IN", "illinois": "IL", "california": "CA", "arizona": "AZ",
}


def zone_for(state: Optional[str], lat: float, lng: float) -> Tuple[str, bool]:
    """(IANA zone, approximate?) for a catch location."""
    st = (state or "").strip()
    st = STATE_NAMES.get(st.lower(), st.upper())
    if st in SPLIT_STATES:
        line, east, west = SPLIT_STATES[st]
        if st == "OR":
            return (west if lng > line else east), True
        return (west if lng < line else east), abs(lng - line) < 1.0
    if st in STATE_ZONES:
        return STATE_ZONES[st], False
    # No usable state: continental US longitude bands, else unknown.
    if 24 <= lat <= 50 and -125 <= lng <= -66:
        if lng >= -85.5:
            return ET, True
        if lng >= -101.5:
            return CT, True
        if lng >= -114.0:
            return MT, True
        return PT, True
    return "UTC", True


def _parse_created(created_at: Optional[str]) -> Optional[datetime]:
    """created_at is the server's CURRENT_TIMESTAMP (UTC on Render), naive text."""
    if not created_at:
        return None
    try:
        dt = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _utc_date(d: Date, t: str, zone: ZoneInfo) -> Date:
    hh, mm = (int(x) for x in t[:5].split(":"))
    local = datetime(d.year, d.month, d.day, hh, mm, tzinfo=zone)
    return local.astimezone(timezone.utc).date()


def assess(c: Any) -> Optional[Dict[str, Any]]:
    """Proposal for one catch, or None if it isn't affected (or can't be judged)."""
    if not c.time or not c.date or c.lat is None or c.lng is None:
        return None
    try:
        stored = Date.fromisoformat(str(c.date)[:10])
        name, approx = zone_for(c.state, float(c.lat), float(c.lng))
        zone = ZoneInfo(name)
        if _utc_date(stored - timedelta(days=1), str(c.time), zone) != stored:
            return None  # its local time never crosses UTC midnight: not affected
    except (ValueError, TypeError):
        return None

    proposed = stored - timedelta(days=1)
    status = "approx_zone" if approx else "standard"
    note = None
    created = _parse_created(getattr(c, "created_at", None))
    if created is not None:
        saved_local = created.astimezone(zone).date()
        if proposed > saved_local:
            # Still dated after the day it was saved: edited and re-saved at least once more.
            status = "review"
            note = f"saved {saved_local.isoformat()}; true date is on or before it (edited and re-saved)"
            proposed = saved_local
    return {
        "catch_id": c.id,
        "lake": c.lake_name,
        "source": c.source,
        "stored_date": stored.isoformat(),
        "time": str(c.time)[:5],
        "zone": name,
        "proposed_date": proposed.isoformat(),
        "status": status,
        "note": note,
    }


class DateFixLog:
    """Catches this tool corrected: catch_id -> the date it set."""

    DDL = """CREATE TABLE IF NOT EXISTS catch_date_fixes (
        catch_id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        from_date TEXT NOT NULL,
        to_date TEXT NOT NULL,
        fixed_at REAL NOT NULL
    )"""

    def __init__(self, db_path: Optional[str] = None) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if (url and url.startswith("postgres") and not db_path) else None
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            path = db_path or os.path.join(base, "catch_date_fixes.sqlite3")
            def _sqlite():
                conn = sqlite3.connect(path)
                conn.row_factory = sqlite3.Row
                return conn
            self._connect = _sqlite
            self._ph = "?"
        with self._connect() as conn:
            conn.execute(self.DDL)
            conn.commit()

    def fixed_dates(self, email: str) -> Dict[str, str]:
        with self._connect() as conn:
            rows = conn.execute(f"SELECT catch_id, to_date FROM catch_date_fixes WHERE email = {self._ph}",
                                (email.lower().strip(),)).fetchall()
        return {r["catch_id"]: r["to_date"] for r in rows}

    def record(self, email: str, catch_id: str, from_date: str, to_date: str) -> None:
        p = self._ph
        with self._connect() as conn:
            conn.execute(
                f"""INSERT INTO catch_date_fixes (catch_id, email, from_date, to_date, fixed_at)
                    VALUES ({p}, {p}, {p}, {p}, {p})
                    ON CONFLICT (catch_id) DO UPDATE SET from_date = excluded.from_date,
                        to_date = excluded.to_date, fixed_at = excluded.fixed_at""",
                (catch_id, email.lower().strip(), from_date, to_date, _time.time()))
            conn.commit()


def _skip_reason(c: Any, fixed: Dict[str, str]) -> Optional[str]:
    if getattr(c, "utc_offset_min", None) is not None:
        return "saved_by_fixed_app"
    if fixed.get(c.id) == str(c.date)[:10]:
        return "already_fixed"
    return None


def find_shifted(catches: Iterable[Any], fixed: Optional[Dict[str, str]] = None) -> List[Dict[str, Any]]:
    fixed = fixed or {}
    out = [p for p in (assess(c) for c in catches if not _skip_reason(c, fixed)) if p]
    return sorted(out, key=lambda p: (p["status"] != "review", p["stored_date"]))


def fix_catch_dates(email: str, dry_run: bool = True, apply: str = "none",
                    catch_ids: Optional[List[str]] = None) -> Dict[str, Any]:
    """Report (and optionally fix) one account's shifted catches.

    apply: "none" (default), "standard" (standard + approx_zone rows),
    "ids" (exactly `catch_ids`, e.g. reviewed rows), or "mark" (record
    `catch_ids` as already correct without changing them). Ignored when dry_run."""
    from app.services.catches import CatchStore

    store = CatchStore()
    log = DateFixLog()
    catches = store.list_by_user(email, limit=10_000)
    fixed = log.fixed_dates(email)
    skipped: Dict[str, int] = {}
    for c in catches:
        why = _skip_reason(c, fixed)
        if why:
            skipped[why] = skipped.get(why, 0) + 1
    proposals = find_shifted(catches, fixed)

    by_id = {c.id: c for c in catches}
    to_fix: List[Dict[str, Any]] = []
    if not dry_run:
        if apply == "standard":
            to_fix = [p for p in proposals if p["status"] in ("standard", "approx_zone")]
        elif apply == "ids":
            wanted = set(catch_ids or [])
            to_fix = [p for p in proposals if p["catch_id"] in wanted]
        elif apply == "mark":
            for p in proposals:
                if p["catch_id"] in set(catch_ids or []):
                    log.record(email, p["catch_id"], p["stored_date"], p["stored_date"])
            marked = [p for p in proposals if p["catch_id"] in set(catch_ids or [])]
            proposals = [p for p in proposals if p["catch_id"] not in set(catch_ids or [])]
            skipped["already_fixed"] = skipped.get("already_fixed", 0) + len(marked)

    for p in to_fix:
        c = by_id[p["catch_id"]]
        updates: Dict[str, Any] = {"date": p["proposed_date"]}
        if c.weather_source != "manual":
            updates.update({"weather_source": None, "water_temp": None, "water_temp_source": None})
        store.update(c.id, email, **updates)
        log.record(email, c.id, p["stored_date"], p["proposed_date"])

    counts: Dict[str, int] = {}
    for p in proposals:
        counts[p["status"]] = counts.get(p["status"], 0) + 1
    return {
        "dry_run": dry_run,
        "catches": len(catches),
        "shifted": len(proposals),
        "by_status": counts,
        "fixed": len(to_fix),
        "skipped": skipped,
        "next_step": ("run /admin/backfill-catch-weather for this email to refetch weather for the corrected days"
                      if to_fix else None),
        "proposals": proposals,
    }
