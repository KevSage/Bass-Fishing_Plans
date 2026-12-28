# apps/api/app/services/sonar_uploads.py
"""
Fishfinder uploads: an angler's own sonar files become their private depth chart.

Flow (matches the app's three screens):
  1. stage   — the file is read and held; nothing changes yet. The angler sees
               readings, depth range, scan path and whether it's on the chosen lake.
  2. add     — the chart for that lake is rebuilt from ALL of the angler's added
               scans on it (chart_builder: one value per cell per scan, median
               across scans), so re-uploading or overlapping passes never inflate
               coverage. Runs in the background; the app polls the scan.
  3. result  — what actually changed: acres newly charted (measured / near /
               estimated), readings added, depth range, chart version.

A failed build leaves the previous chart untouched. Removing a scan rebuilds the
chart from the rest (or deletes it when none are left).

Formats are adapters (FORMATS): Deeper CSV today; other units (Humminbird XPLORE,
...) are added as new adapters once a real recording and parser exist. Nothing
is claimed for a format without one.

Uploading is Pro (owner decision, Dec 27 2026); seeing the page, the supported
formats and removing your own scans are not gated.

Raw files are kept (gzipped) so charts can be rebuilt when the builder improves,
and are removed with the account (account_deletion.TABLES).
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import sqlite3
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from app.services.chart_builder import Scan, build_chart, outline_rings, parse_deeper_csv

MAX_FILE_BYTES = 60 * 1024 * 1024      # raw text; a long Deeper day is ~5 MB
STAGED_TTL_S = 24 * 3600               # staged files not added within a day are dropped
PROCESSING_STALE_S = 15 * 60           # a build that never finished (restart) can be retried
PATH_POINTS = 1500                     # scan path points returned for drawing
M_TO_FT = 3.28084

# Lake check: share of readings inside the chosen lake's outline
MATCH_MIN, PARTIAL_MIN = 0.8, 0.2


# ---------------------------------------------------------------- formats
@dataclass(frozen=True)
class Format:
    id: str
    label: str
    extensions: Tuple[str, ...]
    parse: Callable[[str], Scan]
    detect: Callable[[str], bool]
    help: str


def _detect_deeper(text: str) -> bool:
    head = text.lstrip("﻿")[:300].lower()
    first = head.splitlines()[0] if head else ""
    return "latitude" in first and ("longtitude" in first or "longitude" in first) and "depth" in first and "time" in first


FORMATS: Dict[str, Format] = {
    "deeper_csv": Format(
        id="deeper_csv",
        label="Deeper (CSV export)",
        extensions=(".csv",),
        parse=lambda text: parse_deeper_csv(text, source="Deeper"),
        detect=_detect_deeper,
        help=("In the Fish Deeper app, open the scan in History and export it as CSV after it has "
              "synced. Only scans recorded in Boat or On-shore GPS mode include positions."),
    ),
}

# Shown so anglers know what's coming, never accepted
NOT_YET = [{"id": "humminbird", "label": "Humminbird", "status": "not_supported_yet"}]


def formats_public() -> Dict[str, Any]:
    return {
        "formats": [{"id": f.id, "label": f.label, "extensions": list(f.extensions), "help": f.help,
                     "status": "supported"} for f in FORMATS.values()],
        "not_supported_yet": NOT_YET,
    }


def detect_format(text: str, requested: Optional[str] = None) -> Optional[Format]:
    if requested:
        f = FORMATS.get(requested)
        return f if f and f.detect(text) else None
    return next((f for f in FORMATS.values() if f.detect(text)), None)


# ---------------------------------------------------------------- access
def can_upload(email: str) -> bool:
    """Pro (or FREE_MODE during beta). Same rule the plan generator uses."""
    if os.getenv("FREE_MODE", "false").lower() == "true":
        return True
    from app.services.subscribers import SubscriberStore
    try:
        return bool(SubscriberStore().is_active(email))
    except Exception:
        return False


# ---------------------------------------------------------------- geometry
def _inside(lat: float, lng: float, rings: Sequence[Sequence[Tuple[float, float]]]) -> bool:
    """Even-odd over all rings, so islands (holes) count as outside."""
    inside = False
    for ring in rings:
        n = len(ring)
        j = n - 1
        for i in range(n):
            yi, xi = ring[i]
            yj, xj = ring[j]
            if (yi > lat) != (yj > lat) and lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi:
                inside = not inside
            j = i
    return inside


async def water_outline(lake_key: str, email: str) -> Optional[Dict[str, Any]]:
    """{name, gnis_id, acres, rings} for a water key, or None if it has no outline."""
    kind, _, ident = (lake_key or "").partition(":")
    if not ident:
        return None
    if kind == "custom":
        from app.services.custom_lakes import CustomLakeStore
        lake = CustomLakeStore().get(ident, email)
        if not lake or len(lake.anchors or []) < 3:
            return None
        return {"name": lake.name, "gnis_id": "", "acres": None, "rings": outline_rings({"anchors": lake.anchors})}
    gnis = ""
    name = ""
    anchors_fallback = None
    acres = None
    if kind == "cat":
        from app.services.lake_keys import current
        lake = current().by_cid.get(ident)
        if not lake:
            return None
        name, acres = lake.get("name") or "", lake.get("acres")
        gnis = str(lake.get("usgs_gnis_id") or "")
        anchors_fallback = lake.get("anchors")
    elif kind == "gnis":
        gnis = ident
    elif kind == "nhd":
        from app.services.usgs_lakes import USGSWaterbodyStore
        wb = USGSWaterbodyStore().get(ident)
        if not wb:
            return None
        rings = [[(y, x) for x, y in r] for r in wb.get("rings") or []]
        return {"name": wb.get("name") or "Unnamed water", "gnis_id": "", "acres": wb.get("area_acres"),
                "rings": [r for r in rings if len(r) >= 3]}
    if gnis:
        try:
            from fastapi import HTTPException
            from app.routes.lakes import water_by_gnis
            w = await water_by_gnis(gnis)
            rings = outline_rings(w)
            if rings:
                return {"name": name or w.get("name") or "", "gnis_id": gnis, "acres": acres or w.get("acres"),
                        "rings": rings}
        except HTTPException:
            pass
        except Exception as e:
            print(f"[SonarUpload] official outline unavailable for {gnis}: {e}")
    if anchors_fallback and len(anchors_fallback) >= 3:
        return {"name": name, "gnis_id": gnis, "acres": acres, "rings": outline_rings({"anchors": anchors_fallback})}
    return None


# ---------------------------------------------------------------- summary
def summarize(scan: Scan, rings: Optional[Sequence[Sequence[Tuple[float, float]]]]) -> Dict[str, Any]:
    s = scan.soundings
    if not s:
        raise ValueError("This file has no depth readings with GPS positions. "
                         "Deeper only records positions in Boat or On-shore GPS mode.")
    depths = sorted(p[3] for p in s)
    lo, hi = depths[int(0.01 * (len(depths) - 1))], depths[int(0.99 * (len(depths) - 1))]
    step = max(1, -(-len(s) // PATH_POINTS))          # ceil: never more than PATH_POINTS
    path = [[round(p[2], 6), round(p[1], 6)] for p in s[::step]]          # [lng, lat]
    sample = s[::max(1, len(s) // 4000)]
    if rings:
        share = sum(1 for p in sample if _inside(p[1], p[2], rings)) / len(sample)
        check = "match" if share >= MATCH_MIN else "partial" if share >= PARTIAL_MIN else "elsewhere"
    else:
        share, check = None, "no_outline"
    mid = s[len(s) // 2]
    return {
        "readings": len(s),
        "raw_pings": scan.raw_pings,
        "gps_fixes": scan.gps_fixes,
        "depth_ft": {"min": round(lo * M_TO_FT), "max": round(hi * M_TO_FT)},
        "started_at": scan.start.isoformat() if scan.start else None,
        "duration_min": round((s[-1][0] - s[0][0]) / 60000),
        "lake_check": check,
        "inside_share": round(share, 3) if share is not None else None,
        "center": {"lat": round(mid[1], 6), "lng": round(mid[2], 6)},
        "path": path,
    }


def _charted(cov: Optional[Dict[str, Any]]) -> Dict[str, float]:
    cov = cov or {}
    m, n, f = (float(cov.get(k) or 0) for k in ("measured", "near", "far"))
    return {"measured": m, "near": n, "far": f, "total": round(m + n + f, 1)}


# ---------------------------------------------------------------- store
class SonarScanStore:
    DDL = """CREATE TABLE IF NOT EXISTS sonar_scans (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        lake_key TEXT NOT NULL,
        lake_name TEXT,
        format TEXT NOT NULL,
        label TEXT,
        file_sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT,
        result TEXT,
        error TEXT,
        raw {blob} NOT NULL,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL
    )"""

    def __init__(self, sqlite_path: Optional[str] = None) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute(self.DDL.format(blob="BYTEA"))
                conn.execute("CREATE INDEX IF NOT EXISTS idx_sonar_scans_owner ON sonar_scans(email, lake_key)")
                conn.execute("ALTER TABLE sonar_scans ADD COLUMN IF NOT EXISTS discovery TEXT")
                conn.commit()
            self._ph = "%s"
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = sqlite_path or os.path.join(base, "sonar_scans.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(self.DDL.format(blob="BLOB"))
                conn.execute("CREATE INDEX IF NOT EXISTS idx_sonar_scans_owner ON sonar_scans(email, lake_key)")
                try:
                    conn.execute("ALTER TABLE sonar_scans ADD COLUMN discovery TEXT")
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

    COLS = "id, email, lake_key, lake_name, format, label, file_sha256, status, summary, result, error, created_at, updated_at"

    def insert(self, row: Dict[str, Any], raw_text: str) -> None:
        self._q(f"INSERT INTO sonar_scans ({self.COLS}, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (row["id"], row["email"], row["lake_key"], row.get("lake_name"), row["format"], row.get("label"),
                 row["file_sha256"], row["status"], json.dumps(row.get("summary")), None, None,
                 row["created_at"], row["created_at"], gzip.compress(raw_text.encode("utf-8"), 6, mtime=0)))

    def get(self, email: str, scan_id: str) -> Optional[Dict[str, Any]]:
        rows = self._q(f"SELECT {self.COLS} FROM sonar_scans WHERE id = ? AND email = ?", (scan_id, email))
        return self._decode(rows[0]) if rows else None

    def list(self, email: str, lake_key: Optional[str] = None, statuses: Sequence[str] = ()) -> List[Dict[str, Any]]:
        sql, args = f"SELECT {self.COLS} FROM sonar_scans WHERE email = ?", [email]
        if lake_key:
            sql += " AND lake_key = ?"
            args.append(lake_key)
        if statuses:
            sql += " AND status IN (" + ",".join("?" for _ in statuses) + ")"
            args.extend(statuses)
        return [self._decode(r) for r in self._q(sql + " ORDER BY created_at", tuple(args))]

    def raw(self, email: str, scan_id: str) -> str:
        rows = self._q("SELECT raw FROM sonar_scans WHERE id = ? AND email = ?", (scan_id, email))
        b = rows[0]["raw"]
        return gzip.decompress(bytes(b)).decode("utf-8")

    def set(self, email: str, scan_id: str, **fields: Any) -> None:
        cols, args = [], []
        for k, v in fields.items():
            cols.append(f"{k} = ?")
            args.append(json.dumps(v) if k in ("summary", "result") and v is not None else v)
        cols.append("updated_at = ?")
        args.append(time.time())
        self._q(f"UPDATE sonar_scans SET {', '.join(cols)} WHERE id = ? AND email = ?", tuple(args + [scan_id, email]))

    def discovery(self, email: str, scan_id: str) -> Optional[Dict[str, Any]]:
        rows = self._q("SELECT discovery FROM sonar_scans WHERE id = ? AND email = ?", (scan_id, email))
        if not rows or not rows[0].get("discovery"):
            return None
        return json.loads(rows[0]["discovery"])

    def set_discovery(self, email: str, scan_id: str, value: Dict[str, Any]) -> None:
        self._q("UPDATE sonar_scans SET discovery = ? WHERE id = ? AND email = ?", (json.dumps(value), scan_id, email))

    def delete(self, email: str, scan_id: str) -> None:
        self._q("DELETE FROM sonar_scans WHERE id = ? AND email = ?", (scan_id, email))

    def drop_old_staged(self) -> None:
        self._q("DELETE FROM sonar_scans WHERE status = 'staged' AND created_at < ?", (time.time() - STAGED_TTL_S,))

    @staticmethod
    def _decode(r: Dict[str, Any]) -> Dict[str, Any]:
        for k in ("summary", "result"):
            if isinstance(r.get(k), str):
                r[k] = json.loads(r[k])
        return r


def public_scan(r: Dict[str, Any], include_path: bool = False) -> Dict[str, Any]:
    summary = dict(r.get("summary") or {})
    if not include_path:
        summary.pop("path", None)
    status = r["status"]
    if status == "processing" and time.time() - float(r.get("updated_at") or 0) > PROCESSING_STALE_S:
        status = "failed"
    return {"id": r["id"], "lake_key": r["lake_key"], "lake_name": r.get("lake_name"), "format": r["format"],
            "label": r.get("label"), "status": status, "summary": summary, "result": r.get("result"),
            "error": r.get("error") if status == "failed" else None, "created_at": r.get("created_at")}


# ---------------------------------------------------------------- operations
async def stage(email: str, lake_key: str, text: str, *, label: str = "", lake_name: str = "",
                fmt: Optional[str] = None, store: Optional[SonarScanStore] = None) -> Dict[str, Any]:
    """Read and hold a file; returns the review summary. Raises ValueError with an angler-facing message."""
    store = store or SonarScanStore()
    store.drop_old_staged()
    if len(text.encode("utf-8")) > MAX_FILE_BYTES:
        raise ValueError("This file is too large to upload (60 MB limit).")
    f = detect_format(text, fmt)
    if not f:
        supported = ", ".join(x.label for x in FORMATS.values())
        raise ValueError(f"This file isn't a supported fishfinder export. Supported: {supported}.")
    scan = f.parse(text)
    water = await water_outline(lake_key, email)
    summary = summarize(scan, water["rings"] if water else None)
    if f.id == "deeper_csv":
        # Survey checks for the review screen: lake-local clock, gaps, GPS coverage, unit doubts
        from app.services import discovery as dv
        sv = dv.series(text)
        summary["zone"] = dv.lake_zone(sv["rows"])
        summary["survey"] = {"counts": sv["counts"], "flags": sv["flags"], "duration_s": sv.get("duration_s", 0)}
    sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
    dup = next((r for r in store.list(email, lake_key, ("added", "processing")) if r["file_sha256"] == sha), None)
    summary["already_added"] = bool(dup)
    row = {"id": "scan_" + uuid.uuid4().hex[:12], "email": email, "lake_key": lake_key,
           "lake_name": lake_name or (water or {}).get("name") or "", "format": f.id, "label": label[:120],
           "file_sha256": sha, "status": "staged", "summary": summary, "created_at": time.time()}
    store.insert(row, text)
    return public_scan(row, include_path=True)


def _parse_stored(store: SonarScanStore, email: str, r: Dict[str, Any]) -> Scan:
    scan = FORMATS[r["format"]].parse(store.raw(email, r["id"]))
    scan.label = r.get("label") or ""
    return scan


async def rebuild(email: str, lake_key: str, *, store: Optional[SonarScanStore] = None,
                  extra: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Rebuild this lake's chart from every added scan (plus `extra`, the scan being added).
    Returns {chart_id, before, after, version}. The chart is only written on success."""
    from app.services.personal_charts import PersonalChartStore
    store = store or SonarScanStore()
    charts = PersonalChartStore()
    rows = store.list(email, lake_key, ("added",))
    if extra:
        rows = [r for r in rows if r["id"] != extra["id"]] + [extra]
    # identical files count once
    seen, unique = set(), []
    for r in rows:
        if r["file_sha256"] not in seen:
            seen.add(r["file_sha256"])
            unique.append(r)
    existing = charts.find_by_lake(email, lake_key)
    before = _charted((existing or {}).get("coverage"))
    if not unique:
        if existing:
            charts.delete(email, existing["id"])
        return {"chart_id": None, "before": before, "after": _charted(None), "version": None}
    water = await water_outline(lake_key, email)
    scans = [_parse_stored(store, email, r) for r in unique]
    built = build_chart(scans, water["rings"] if water else [], lake_gnis_id=(water or {}).get("gnis_id") or "",
                        lake_name=(water or {}).get("name") or unique[0].get("lake_name") or "",
                        source=FORMATS[unique[0]["format"]].label.split(" (")[0],
                        lake_acres=(water or {}).get("acres"))
    if existing:
        version = charts.replace(email, existing["id"], built["meta"], built["grid"], built["conf"])
        chart_id = existing["id"]
    else:
        chart_id = charts.create(email, built["meta"], built["grid"], built["conf"], lake_key=lake_key)
        version = 1
    return {"chart_id": chart_id, "before": before, "after": _charted(built["meta"].get("coverage")),
            "version": version, "outline": bool(water and water.get("rings"))}


async def add(email: str, scan_id: str, store: Optional[SonarScanStore] = None) -> Dict[str, Any]:
    """Background job: add a staged scan to its lake's chart."""
    store = store or SonarScanStore()
    r = store.get(email, scan_id)
    if not r:
        return {}
    try:
        if (r.get("summary") or {}).get("already_added"):
            # Same file is already in this map: record it, don't rebuild (nothing would change)
            from app.services.personal_charts import PersonalChartStore
            existing = PersonalChartStore().find_by_lake(email, r["lake_key"]) or {}
            now = _charted(existing.get("coverage"))
            result = {"chart_id": existing.get("id"), "chart_version": existing.get("version"),
                      "newly_charted_acres": {k: 0.0 for k in ("measured", "near", "far", "total")},
                      "charted_acres": now, "readings_added": 0,
                      "depth_ft": (r.get("summary") or {}).get("depth_ft")}
            store.set(email, scan_id, status="added", result=result, error=None)
            return result
        out = await rebuild(email, r["lake_key"], store=store, extra={**r, "status": "added"})
        gained = {k: round(max(0.0, out["after"][k] - out["before"][k]), 1) for k in ("measured", "near", "far", "total")}
        summary = r.get("summary") or {}
        result = {"chart_id": out["chart_id"], "chart_version": out["version"],
                  "newly_charted_acres": gained, "charted_acres": out["after"],
                  "readings_added": 0 if summary.get("already_added") else summary.get("readings"),
                  "depth_ft": summary.get("depth_ft"),
                  # area is measured inside the lake outline; without one it can't be (chart still built)
                  "area_measurable": out.get("outline", True)}
        store.set(email, scan_id, status="added", result=result, error=None)
        _discover_quietly(email, store.get(email, scan_id), store)
        return result
    except Exception as e:
        print(f"[SonarUpload] build failed for {scan_id}: {type(e).__name__}: {e}")
        store.set(email, scan_id, status="failed",
                  error="We couldn't build the map from this scan. Your existing map is unchanged.")
        return {}


def _discover_quietly(email: str, r: Optional[Dict[str, Any]], store: SonarScanStore) -> None:
    """Review passes for a newly added scan. Never fails the upload."""
    if not r or r.get("format") != "deeper_csv":
        return
    try:
        discovery_for(email, r["id"], store=store)
    except Exception as e:
        print(f"[SonarUpload] discovery skipped for {r['id']}: {type(e).__name__}: {e}")


def discovery_for(email: str, scan_id: str, store: Optional[SonarScanStore] = None) -> Optional[Dict[str, Any]]:
    """Cached discovery for a scan; recomputed when the detector version changes."""
    from app.services import discovery as dv
    store = store or SonarScanStore()
    r = store.get(email, scan_id)
    if not r:
        return None
    cached = store.discovery(email, scan_id)
    if cached and cached.get("detector_version") == dv.DETECTOR_VERSION:
        return cached
    out = dv.discover(store.raw(email, scan_id), scan_id=scan_id, lake_key=r["lake_key"])
    store.set_discovery(email, scan_id, out)
    return out


def series_for(email: str, scan_id: str, store: Optional[SonarScanStore] = None) -> Optional[Dict[str, Any]]:
    """Per-second survey for replay (not cached: rebuilt from the kept raw file, ~2 s for 4 h)."""
    from app.services import discovery as dv
    store = store or SonarScanStore()
    r = store.get(email, scan_id)
    if not r:
        return None
    s = dv.series(store.raw(email, scan_id))
    return {**s, "zone": dv.lake_zone(s["rows"]), "scan_id": scan_id, "lake_key": r["lake_key"],
            "lake_name": r.get("lake_name"), "label": r.get("label"), "format": r["format"]}


async def remove(email: str, scan_id: str, store: Optional[SonarScanStore] = None) -> Dict[str, Any]:
    """Remove a scan; an added scan's lake chart is rebuilt from the remaining scans."""
    store = store or SonarScanStore()
    r = store.get(email, scan_id)
    if not r:
        raise LookupError("scan not found")
    store.delete(email, scan_id)
    try:
        from app.services.discovery import MarkStore
        MarkStore().delete_for_scan(email, scan_id)   # decisions about a removed scan go with it
    except Exception as e:
        print(f"[SonarUpload] marks cleanup failed for {scan_id}: {e}")
    if r["status"] == "added":
        out = await rebuild(email, r["lake_key"], store=store)
        return {"removed": True, "chart_id": out["chart_id"], "charted_acres": out["after"]}
    return {"removed": True}
