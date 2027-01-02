# apps/api/app/services/depth_maps.py
"""
Depth maps for lakes with a real bathymetric survey.

A lake's depth map is a grid of lake-BOTTOM elevations (not depths). The app
computes depth = current lake level - bottom elevation, so the map follows the
water: Randy Poynter was 4 ft below its survey level in Nov 2026, and a depth
map frozen at survey day would have read 4 ft too deep everywhere.

Lake level comes from the lake's USGS gauge (parameter 00062, reservoir water
surface elevation). Never use NHD's normal-pool attribute for depth: for Randy
Poynter it says 705.4 ft; the gauge says ~730-735 ft.

Grid file: data/depth/<id>.u16.gz, uint16 little-endian, row 0 = north edge,
value = (bottom elevation m - 200) * 100, 65535 = no data. `corners` are the
grid's outer corners [lng, lat] in order NW, NE, SE, SW.

A lake with no gauge has level_basis "full_pool": depths are at full pool
(survey_level_ft), and the app says so instead of naming a level it doesn't know.

Adding a lake: grid the survey points, write the .u16.gz, add an entry below.
elev_offset_m must be below the deepest point of the bed.
"""

from __future__ import annotations

import os
import sqlite3
import time
from typing import Any, Dict, List, Optional

import httpx

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data", "depth")
NWIS_IV_URL = "https://waterservices.usgs.gov/nwis/iv/"
LEVEL_TTL_S = 15 * 60

LAKES: Dict[str, Dict[str, Any]] = {
    "00320229": {
        "id": "00320229",
        "gnis_id": "00320229",
        "name": "Randy Poynter Lake",
        "state": "GA",
        "grid": "00320229.u16.gz",
        "grid_version": 1,
        "width": 863,
        "height": 1220,
        "cell_m": 3.0,
        "elev_offset_m": 200.0,
        "elev_scale": 100.0,
        "corners": [[-83.95673929161723, 33.76182361645993], [-83.9288186474661, 33.762489849481184],
                    [-83.92769724606059, 33.72952247967887], [-83.95560723759229, 33.72885707129266]],
        "bbox": [-83.9568, 33.7288, -83.9277, 33.7625],
        "gauge_site": "02207414",
        "survey_level_ft": 734.5,
        "survey": "USGS multibeam survey, Nov-Dec 2022",
        "citation": "Whaling & Bolton, USGS SIM 3523; data doi:10.5066/P9G9YVDU (public domain)",
        "accuracy_ft": 0.3,
        # Source-aware metadata (spec v2 §3.4)
        "survey_date": "2022-12",
        "vertical_datum": "NAVD88",
        "datum_offset_ft": 0.0,        # added to the gauge reading to get water surface in the grid's datum
        "resolution_m": 3.0,
        "source": "USGS multibeam + 3DEP lidar (SIM 3523)",
        "license": "Public domain (USGS)",
        "model_version": "00320229:v1",
    },
    # Newer than the USGS lake names, so there's no GNIS id: the app matches it by area. Not Hard Labor
    # Creek Lake, the state park's lake to the south-east (catalog hard-labor-creek-lake-ga).
    # The bed is the valley as USGS lidar mapped it before the lake filled. Checked against the 2019
    # lidar on dry land (median difference 0.1 ft, 90% within 0.8 ft), against the published depth at
    # the dam (82.7 vs 82 ft), and against the published area (1,276 of 1,370 acres).
    "hard-labor-creek-reservoir-ga": {
        "id": "hard-labor-creek-reservoir-ga",
        "gnis_id": "",
        "name": "Hard Labor Creek Reservoir",
        "state": "GA",
        "grid": "hard-labor-creek-reservoir-ga.u16.gz",
        "grid_version": 1,
        "width": 1016,
        "height": 1603,
        "cell_m": 4.0,
        "elev_offset_m": 150.0,
        "elev_scale": 100.0,
        "corners": [[-83.6719215469161, 33.72817692943334], [-83.62810007906558, 33.72911794267648],
                    [-83.6263403455443, 33.67134679203187], [-83.67013255558868, 33.67040782027145]],
        "bbox": [-83.6715, 33.6706, -83.6273, 33.7283],
        "gauge_site": "",
        "level_basis": "full_pool",
        "survey_level_ft": 700.0,      # spillway
        "survey": "USGS lidar, 2010-11, before the lake filled",
        "citation": "USGS National Elevation Dataset 1/9 arc-second, GA 17 Counties Lot 4 East (public domain)",
        "accuracy_ft": 1.0,
        "survey_date": "2011",
        "vertical_datum": "NAVD88",
        "datum_offset_ft": 0.0,
        "resolution_m": 4.0,
        "source": "USGS lidar of the valley before the lake filled",
        "license": "Public domain (USGS)",
        "model_version": "hard-labor-creek-reservoir-ga:v1",
    },
}

_levels: Dict[str, Dict[str, Any]] = {}


def public(lake: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in lake.items() if k != "grid"}


def list_lakes() -> List[Dict[str, Any]]:
    return [public(l) for l in LAKES.values()]


def grid_path(lake_id: str) -> Optional[str]:
    lake = LAKES.get(lake_id)
    if not lake:
        return None
    p = os.path.join(DATA_DIR, lake["grid"])
    return p if os.path.exists(p) else None


async def current_level(lake_id: str) -> Optional[Dict[str, Any]]:
    """Latest gauge reading (cached 15 min). Falls back to the last good
    reading (stale=True), then to the survey-day level (full pool when there's no gauge)."""
    lake = LAKES.get(lake_id)
    if not lake:
        return None
    if not lake["gauge_site"]:
        return _survey_level(lake)
    cached = _levels.get(lake_id)
    if cached and time.time() - cached["fetched_at"] < LEVEL_TTL_S:
        return cached["value"]
    value: Optional[Dict[str, Any]] = None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(NWIS_IV_URL, params={
                "format": "json", "sites": lake["gauge_site"], "parameterCd": "00062", "period": "P7D"})
            r.raise_for_status()
            series = r.json()["value"]["timeSeries"]
            pts = [p for s in series for v in s["values"] for p in v["value"]
                   if p.get("value") not in (None, "", "-999999")]
            if pts:
                last = pts[-1]
                value = {"level_ft": round(float(last["value"]), 2), "observed_at": last["dateTime"],
                         "source": "usgs_gauge", "site": lake["gauge_site"], "stale": False}
    except Exception:
        value = None
    off = float(lake.get("datum_offset_ft") or 0.0)
    if value:
        value["surface_ft"] = round(value["level_ft"] + off, 2)   # in the grid's vertical datum
        _levels[lake_id] = {"value": value, "fetched_at": time.time()}
        return value
    if cached:
        return {**cached["value"], "stale": True}
    return _survey_level(lake)


def _survey_level(lake: Dict[str, Any]) -> Dict[str, Any]:
    return {"level_ft": lake["survey_level_ft"], "surface_ft": lake["survey_level_ft"],
            "observed_at": None, "source": "survey", "stale": True}


# ------------------------------------------------------------ depth checks
# Field checks: the app's estimate vs. what a sonar read at the same spot.
class DepthCheckStore:
    DDL = """CREATE TABLE IF NOT EXISTS depth_checks (
        id {pk},
        email TEXT NOT NULL,
        lake_id TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        gps_accuracy_m REAL,
        estimate_ft REAL,
        range_low_ft REAL,
        range_high_ft REAL,
        level_ft REAL,
        observed_ft REAL,
        note TEXT,
        client_time TEXT,
        created_at REAL NOT NULL
    )"""
    COLS = ("email", "lake_id", "lat", "lng", "gps_accuracy_m", "estimate_ft", "range_low_ft",
            "range_high_ft", "level_ft", "observed_ft", "note", "client_time", "created_at")

    def __init__(self) -> None:
        url = os.getenv("DATABASE_URL")
        self._pg = url if url and url.startswith("postgres") else None
        if self._pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute(self.DDL.format(pk="SERIAL PRIMARY KEY"))
        else:
            base = os.path.dirname(DATA_DIR)
            self._path = os.path.join(base, "depth_checks.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(self.DDL.format(pk="INTEGER PRIMARY KEY AUTOINCREMENT"))

    def add(self, row: Dict[str, Any]) -> None:
        row = {**row, "created_at": time.time()}
        vals = [row.get(c) for c in self.COLS]
        cols = ",".join(self.COLS)
        if self._pg:
            with self._connect() as conn:
                conn.execute(f"INSERT INTO depth_checks ({cols}) VALUES ({','.join(['%s'] * len(vals))})", vals)
                conn.commit()
        else:
            with sqlite3.connect(self._path) as conn:
                conn.execute(f"INSERT INTO depth_checks ({cols}) VALUES ({','.join(['?'] * len(vals))})", vals)

    def recent(self, limit: int = 500) -> List[Dict[str, Any]]:
        sql = "SELECT * FROM depth_checks ORDER BY created_at DESC LIMIT " + str(int(limit))
        if self._pg:
            with self._connect() as conn:
                return [dict(r) for r in conn.execute(sql).fetchall()]
        with sqlite3.connect(self._path) as conn:
            conn.row_factory = sqlite3.Row
            return [dict(r) for r in conn.execute(sql).fetchall()]


def check_summary(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    errs = [r["estimate_ft"] - r["observed_ft"] for r in rows
            if r.get("estimate_ft") is not None and r.get("observed_ft") is not None]
    inside = [r for r in rows if r.get("observed_ft") is not None and r.get("range_low_ft") is not None
              and r["range_low_ft"] - 0.5 <= r["observed_ft"] <= r["range_high_ft"] + 0.5]
    if not errs:
        return {"checks": len(rows)}
    errs_abs = sorted(abs(e) for e in errs)
    return {
        "checks": len(rows),
        "mean_error_ft": round(sum(errs) / len(errs), 2),          # + = app reads deeper than sonar
        "median_abs_error_ft": round(errs_abs[len(errs_abs) // 2], 2),
        "within_range_pct": round(100 * len(inside) / len(errs)),
    }
