# apps/api/app/services/discovery.py
"""
Discovery: turn one uploaded sonar scan into a reviewable, time-ordered survey
and a short list of passes worth revisiting (Clarity Discovery v02).

What this is: deterministic survey observations from the angler's own export.
What it is not: verified structure, slope, hardness, fish or channels. Five
candidates are five crossings to look at again, not five confirmed features.

Pipeline (pure Python; the API has no numpy):
  1. series()   raw Deeper CSV -> one row per elapsed second: median depth (m),
                median temperature (C, zero = missing sentinel), the LAST GPS
                fix in that second. Exact duplicate rows are dropped. Gaps stay
                gaps (no interpolation). Clock problems and unknown units are
                flagged, never silently fixed.
  2. track()    seconds with both depth and a fix -> local metres (east, south)
                around the scan's median latitude, split into segments at gaps
                > 3 s or jumps > 6 m (never draw or measure across them).
  3. detect()   port of the v02 prototype detector (reproduce.py), same
                thresholds, versioned as DETECTOR_VERSION. One depression, one
                rise, one flat and up to two breaks, spaced apart; fewer when
                the evidence is weak.

The merged personal chart (chart_builder) can't reconstruct trip order, so this
works from the raw file kept with each scan (sonar_scans.raw).
"""

from __future__ import annotations

import csv
import io
import math
import statistics
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

DETECTOR_VERSION = "discovery-2026.12-v02"

# series
DEPTH_MIN_M, DEPTH_MAX_M = 0.3, 60.0          # same plausible range as chart_builder
CLOCK_GAP_FLAG_S = 3600                        # a jump this big inside one file is suspicious
# track
SEG_GAP_S, SEG_JUMP_M = 3, 6.0
# detector (exploratory thresholds from the v02 brief; tune only with labelled passes)
SMOOTH_WIN = 5
STEP = 3
MIN_RATE_MPS = 0.22
MIN_STRAIGHTNESS = 0.58
EDGE_N = 6
AMP_MIN_M = 1.5
SIDE_FIXES, SIDE_M = 20, 10.0
FLAT_RANGE_M, FLAT_SEP_M = 0.30, 50.0
BREAK_CHANGE_M, BREAK_TV = 2.0, 1.65
SPACING_M, SPACING_S = 120.0, 150
PLAN = ["depression", "rise", "flat", "break", "break"]

LABELS = {"depression": "Possible depression", "rise": "Shallow rise", "flat": "Flat pass",
          "break_down": "Shallow to deep", "break_up": "Deep to shallow"}
HINTS = {
    "depression": "Cross this low point at a right angle to see whether the bottom rises on both sides.",
    "rise": "Cross this high point again from another direction to see whether it's a rise or a ridge.",
    "flat": "A long even stretch. Repeat the pass to confirm the bottom stays this flat.",
    "break": "Depth changed quickly here. A second pass across it shows where the change starts.",
}


# ---------------------------------------------------------------- 1. series
def _f(v: Optional[str]) -> Optional[float]:
    v = (v or "").strip()
    if not v:
        return None
    try:
        x = float(v)
    except ValueError:
        return None
    return x if math.isfinite(x) else None


def series(text: str) -> Dict[str, Any]:
    """Per-second survey from a Deeper CSV export. Rows: [sec, depth_m, temp_c, lat, lng]
    (None where that second has no value). Plus counts, the time anchor and flags."""
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    seen = set()
    raw = dup = 0
    recs: List[Tuple[int, Optional[float], Optional[float], Optional[float], Optional[float]]] = []
    half_gps = 0
    for row in reader:
        raw += 1
        key = tuple(row.get(k) for k in ("latitude", "longtitude", "longitude", "depth", "temperature", "time"))
        if key in seen:
            dup += 1
            continue
        seen.add(key)
        t = _f(row.get("time"))
        if t is None:
            continue
        lat = _f(row.get("latitude"))
        lng = _f(row.get("longtitude") if row.get("longtitude") is not None else row.get("longitude"))
        if (lat is None) != (lng is None):
            half_gps += 1                       # coordinates must come in pairs
            lat = lng = None
        recs.append((int(t), lat, lng, _f(row.get("depth")), _f(row.get("temperature"))))
    flags: List[str] = ["units_assumed_m_c"]   # the export carries no unit tags
    if not recs:
        return {"rows": [], "t0_ms": None, "counts": {"raw_rows": raw, "duplicate_rows": dup}, "flags": flags + ["empty"]}
    if any(recs[i][0] < recs[i - 1][0] for i in range(1, len(recs))):
        flags.append("timestamps_out_of_order")
    recs.sort(key=lambda r: r[0])
    t0 = recs[0][0]
    if any(recs[i][0] - recs[i - 1][0] > CLOCK_GAP_FLAG_S * 1000 for i in range(1, len(recs))):
        flags.append("suspected_clock_jump")
    bins: Dict[int, Dict[str, Any]] = {}
    out_of_range = 0
    for t, lat, lng, d, tc in recs:
        b = bins.setdefault((t - t0) // 1000, {"d": [], "c": [], "fix": None})
        if lat is not None:
            b["fix"] = (lat, lng)               # sorted by time: the last fix in the second wins
            continue                            # GPS rows carry no depth reading of their own
        if d is not None:
            if DEPTH_MIN_M < d < DEPTH_MAX_M:
                b["d"].append(d)
            else:
                out_of_range += 1
        if tc is not None and tc != 0.0:        # 0.0 = sentinel for "no temperature"
            b["c"].append(tc)
    rows = []
    for sec in sorted(bins):
        b = bins[sec]
        fix = b["fix"]
        rows.append([sec, round(statistics.median(b["d"]), 3) if b["d"] else None,
                     round(statistics.median(b["c"]), 2) if b["c"] else None,
                     fix[0] if fix else None, fix[1] if fix else None])
    depth_s = sum(1 for r in rows if r[1] is not None)
    paired = sum(1 for r in rows if r[1] is not None and r[3] is not None)
    maxd = max((r[1] for r in rows if r[1] is not None), default=None)
    if maxd is not None and maxd > 45:
        flags.append("check_units_depth")       # very deep for inland water in metres
    if paired == 0:
        flags.append("no_gps")
    elif paired < 0.5 * depth_s:
        flags.append("sparse_gps")
    return {
        "rows": rows, "t0_ms": t0,
        "duration_s": rows[-1][0] if rows else 0,
        "counts": {"raw_rows": raw, "duplicate_rows": dup, "depth_seconds": depth_s, "paired_seconds": paired,
                   "seconds_without_depth": (rows[-1][0] + 1 - depth_s) if rows else 0,
                   "depth_out_of_range": out_of_range, "unpaired_coordinates": half_gps},
        "flags": flags,
    }


# ---------------------------------------------------------------- 2. track
def track(rows: Sequence[Sequence[Any]]) -> List[Tuple[int, float, float, float, int]]:
    """[(sec, east_m, south_m, depth_m, segment)] for seconds with depth and a fix."""
    paired = [r for r in rows if r[1] is not None and r[3] is not None]
    if not paired:
        return []
    lat0 = statistics.median(r[3] for r in paired)
    lng0 = statistics.median(r[4] for r in paired)
    ky = 111320.0
    kx = 111320.0 * math.cos(math.radians(lat0))
    out: List[Tuple[int, float, float, float, int]] = []
    seg = 0
    for r in paired:
        x, y = (r[4] - lng0) * kx, -(r[3] - lat0) * ky
        if out:
            ps, px, py, _, _ = out[-1]
            if r[0] - ps > SEG_GAP_S or math.hypot(x - px, y - py) > SEG_JUMP_M:
                seg += 1
        out.append((r[0], x, y, r[1], seg))
    return out


# ---------------------------------------------------------------- 3. detect
def _rolling_median(z: List[float], win: int) -> List[float]:
    h = win // 2
    return [statistics.median(z[max(0, i - h): i + h + 1]) for i in range(len(z))]


def _candidates(trk: Sequence[Tuple[int, float, float, float, int]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    segs: Dict[int, List[Tuple[int, float, float, float, int]]] = {}
    for r in trk:
        segs.setdefault(r[4], []).append(r)
    import bisect
    for v in segs.values():
        t = [r[0] for r in v]
        x = [r[1] for r in v]
        y = [r[2] for r in v]
        z = _rolling_median([r[3] for r in v], SMOOTH_WIN)
        ds = [0.0] + [math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]) for i in range(1, len(v))]
        n = len(v)
        for k in range(0, n, STEP):
            for length in (60, 120):
                j = bisect.bisect_left(t, t[k] + length)
                if j >= n or t[j] - t[k] != length:
                    continue
                m = (k + j) // 2
                dist = math.hypot(x[j] - x[k], y[j] - y[k])
                path = sum(ds[k + 1: j + 1])
                if dist < length * MIN_RATE_MPS or dist < path * MIN_STRAIGHTNESS:
                    continue
                h = z[k: j + 1]
                left, right = statistics.median(h[:EDGE_N]), statistics.median(h[-EDGE_N:])
                lo, hi = min(h), max(h)
                q, b = h.index(hi) + k, h.index(lo) + k

                def add(kind: str, idx: int, score: float) -> None:
                    out.append({"kind": kind, "start": t[k], "at": t[idx], "stop": t[j], "first": left,
                                "last": right, "focus": z[idx], "chord": dist, "x": x[idx], "y": y[idx],
                                "score": score, "low": lo, "high": hi})

                if length == 120:
                    if hi - lo < FLAT_RANGE_M and dist > FLAT_SEP_M:
                        add("flat", m, dist / (1 + (hi - lo)))
                    for idx, dr, kind in ((q, 1, "depression"), (b, -1, "rise")):
                        amp = min((z[idx] - left) * dr, (z[idx] - right) * dr)
                        if (amp >= AMP_MIN_M and min(idx - k, j - idx) > SIDE_FIXES and
                                min(math.hypot(x[idx] - x[u], y[idx] - y[u]) for u in (k, j)) > SIDE_M):
                            add(kind, idx, amp)
                else:
                    change = abs(left - right)
                    tv = sum(abs(h[i] - h[i - 1]) for i in range(1, len(h)))
                    if change > BREAK_CHANGE_M and tv < change * BREAK_TV:
                        mid = (left + right) / 2
                        dev = [abs(v_ - mid) for v_ in h]
                        add("break", k + dev.index(min(dev)), change)
    return out


def detect(trk: Sequence[Tuple[int, float, float, float, int]]) -> List[Dict[str, Any]]:
    """Selected passes, in the prototype's order (depression, rise, flat, break, break)."""
    cand = _candidates(trk)
    for c in cand:
        c["offset"] = abs(c["at"] - (c["start"] + c["stop"]) / 2)
    cand.sort(key=lambda c: (-c["score"], c["offset"], c["start"]))
    chosen: List[Dict[str, Any]] = []
    for kind in PLAN:
        for c in cand:
            if c["kind"] != kind:
                continue
            if all(math.hypot(c["x"] - w["x"], c["y"] - w["y"]) > SPACING_M and abs(c["at"] - w["at"]) > SPACING_S
                   for w in chosen):
                chosen.append(c)
                break
    return chosen


# ---------------------------------------------------------------- public shape
def discover(text: str, *, scan_id: str = "", lake_key: str = "") -> Dict[str, Any]:
    """Series summary + candidates in the API shape (UTC times, metres; the app converts)."""
    s = series(text)
    rows = s["rows"]
    trk = track(rows)
    t0 = s["t0_ms"]
    by_sec = {r[0]: r for r in rows}
    fixes_in = lambda a, b: sum(1 for r in trk if a <= r[0] <= b)  # noqa: E731
    utc = lambda sec: (datetime.fromtimestamp(t0 / 1000, timezone.utc) + timedelta(seconds=sec)).isoformat()  # noqa: E731
    cands = []
    per_type: Dict[str, int] = {}
    for c in detect(trk) if trk else []:
        kind = c["kind"]
        label_kind = kind if kind != "break" else ("break_down" if c["last"] > c["first"] else "break_up")
        per_type[kind] = per_type.get(kind, 0) + 1
        fix = by_sec.get(c["at"])
        flags = []
        if kind == "break" and c["chord"] < 20:
            flags.append("short_displacement")       # repeated fixes: position uncertain
        fixes = fixes_in(c["start"], c["stop"])
        if fixes < (c["stop"] - c["start"]) * 0.9:
            flags.append("gaps_in_window")
        cands.append({
            "id": f"{scan_id}:{kind}:{c['at']}",
            "scan_id": scan_id, "lake_key": lake_key, "detector_version": DETECTOR_VERSION,
            "type": kind, "label": LABELS[label_kind], "rank_in_type": per_type[kind],
            "start_s": c["start"], "focus_s": c["at"], "end_s": c["stop"],
            "start_utc": utc(c["start"]), "focus_utc": utc(c["at"]), "end_utc": utc(c["stop"]),
            "focus_fix": {"lat": fix[3], "lng": fix[4]} if fix and fix[3] is not None else None,
            "depth_m": {"first": round(c["first"], 2), "focus": round(c["focus"], 2), "last": round(c["last"], 2),
                        "low": round(c["low"], 2), "high": round(c["high"], 2), "smoothed": True},
            "net_displacement_m": round(c["chord"]),
            "fixes": fixes,
            "quality_flags": flags,
            "reason": HINTS[kind],
        })
    return {"detector_version": DETECTOR_VERSION, "t0_utc": utc(0) if t0 is not None else None,
            "duration_s": s.get("duration_s", 0), "counts": s["counts"], "flags": s["flags"],
            "segments": (trk[-1][4] + 1) if trk else 0, "candidates": cands}


# ---------------------------------------------------------------- feature switch
def enabled() -> bool:
    """Server switch (DISCOVERY_ENABLED=true). Off: the routes answer 404."""
    import os
    return os.getenv("DISCOVERY_ENABLED", "false").lower() == "true"


def lake_zone(rows: Sequence[Sequence[Any]]) -> Optional[str]:
    """IANA zone at the scan (for lake-local clock display)."""
    fixes = [(r[3], r[4]) for r in rows if r[3] is not None]
    if not fixes:
        return None
    from app.services.catch_dates import zone_for
    lat = statistics.median(f[0] for f in fixes)
    lng = statistics.median(f[1] for f in fixes)
    return zone_for(None, lat, lng)[0]


# ---------------------------------------------------------------- review decisions
class MarkStore:
    """The angler's decisions on candidates, kept apart from detection so they
    survive reprocessing: shortlisted ("Save for next trip"), verified and
    dismissed are independent flags. Each row keeps a snapshot of the candidate
    (type, label, focus time and fix, depths), so a shortlisted pass can be
    reopened even if a later detector version no longer proposes it."""

    DDL = """CREATE TABLE IF NOT EXISTS discovery_marks (
        email TEXT NOT NULL,
        candidate_id TEXT NOT NULL,
        scan_id TEXT NOT NULL,
        lake_key TEXT,
        shortlisted INTEGER NOT NULL DEFAULT 0,
        verified INTEGER NOT NULL DEFAULT 0,
        dismissed INTEGER NOT NULL DEFAULT 0,
        snapshot TEXT,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL,
        PRIMARY KEY (email, candidate_id)
    )"""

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
                conn.execute("CREATE INDEX IF NOT EXISTS idx_discovery_marks_lake ON discovery_marks(email, lake_key)")
                conn.commit()
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = sqlite_path or os.path.join(base, "discovery_marks.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(self.DDL)
            self._ph = "?"

    def _q(self, sql: str, args: tuple = ()) -> List[Dict[str, Any]]:
        import json as _json  # noqa: F401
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

    @staticmethod
    def _out(r: Dict[str, Any]) -> Dict[str, Any]:
        import json
        snap = json.loads(r["snapshot"]) if isinstance(r.get("snapshot"), str) else (r.get("snapshot") or {})
        return {"candidate_id": r["candidate_id"], "scan_id": r["scan_id"], "lake_key": r.get("lake_key"),
                "shortlisted": bool(r["shortlisted"]), "verified": bool(r["verified"]),
                "dismissed": bool(r["dismissed"]), "snapshot": snap, "updated_at": r.get("updated_at")}

    def set(self, email: str, candidate: Dict[str, Any], **flags: bool) -> Dict[str, Any]:
        import json
        import time
        now = time.time()
        snap = {k: candidate.get(k) for k in ("type", "label", "focus_s", "focus_utc", "start_s", "end_s",
                                               "focus_fix", "depth_m", "detector_version")}
        cur = self.get(email, candidate["id"])
        vals = {k: int(bool(flags.get(k, (cur or {}).get(k, False)))) for k in ("shortlisted", "verified", "dismissed")}
        if cur:
            self._q("UPDATE discovery_marks SET shortlisted = ?, verified = ?, dismissed = ?, updated_at = ? "
                    "WHERE email = ? AND candidate_id = ?",
                    (vals["shortlisted"], vals["verified"], vals["dismissed"], now, email, candidate["id"]))
        else:
            self._q("INSERT INTO discovery_marks (email, candidate_id, scan_id, lake_key, shortlisted, verified, "
                    "dismissed, snapshot, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (email, candidate["id"], candidate["scan_id"], candidate.get("lake_key"), vals["shortlisted"],
                     vals["verified"], vals["dismissed"], json.dumps(snap), now, now))
        return self.get(email, candidate["id"])  # type: ignore[return-value]

    def get(self, email: str, candidate_id: str) -> Optional[Dict[str, Any]]:
        rows = self._q("SELECT * FROM discovery_marks WHERE email = ? AND candidate_id = ?", (email, candidate_id))
        return self._out(rows[0]) if rows else None

    def for_scan(self, email: str, scan_id: str) -> List[Dict[str, Any]]:
        return [self._out(r) for r in self._q("SELECT * FROM discovery_marks WHERE email = ? AND scan_id = ?",
                                              (email, scan_id))]

    def shortlist(self, email: str, lake_key: Optional[str] = None) -> List[Dict[str, Any]]:
        sql, args = "SELECT * FROM discovery_marks WHERE email = ? AND shortlisted = 1", [email]
        if lake_key:
            sql += " AND lake_key = ?"
            args.append(lake_key)
        return [self._out(r) for r in self._q(sql + " ORDER BY updated_at DESC", tuple(args))]

    def delete_for_scan(self, email: str, scan_id: str) -> None:
        self._q("DELETE FROM discovery_marks WHERE email = ? AND scan_id = ?", (email, scan_id))
