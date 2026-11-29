# apps/api/app/services/usgs_lakes.py
"""
Official lake outlines from the USGS National Hydrography Dataset (NHD).

Drawn custom-lake outlines (a few pins) miss coves and include shoreline land.
NHD waterbody polygons follow the real shoreline, carry the official name
(GNIS), a permanent ID, area, and normal pool elevation. USGS data is U.S.
public domain.

Lookups hit the USGS map service once per lake; results are stored in our
database (`usgs_waterbodies`) so later lookups are local and can be shipped to
devices for offline use.

Service: https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12
(Waterbody - Large Scale)
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from math import cos, radians
from typing import Any, Dict, List, Optional, Tuple

import httpx

NHD_WATERBODY_QUERY = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query"
LAKE_FTYPES = {390, 436}          # 390 = lake/pond, 436 = reservoir
SIMPLIFY_DEG = 0.00005            # ~5 m server-side simplification
BANK_BUFFER_M = 300               # bank anglers: match within 300 m of the shoreline
REQUEST_TIMEOUT_S = 6.0
SQM_PER_ACRE = 4046.8564224

Ring = List[Tuple[float, float]]  # [(lng, lat), ...] as returned by ArcGIS


# ----------------------------------------------------------------- geometry
def _point_in_ring(lng: float, lat: float, ring: Ring) -> bool:
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lng < xi + (lat - yi) * (xj - xi) / (yj - yi):
            inside = not inside
        j = i
    return inside


def point_in_waterbody(lng: float, lat: float, rings: List[Ring]) -> bool:
    """Even-odd over all rings: inside the outer shoreline and not on an island."""
    return sum(1 for r in rings if _point_in_ring(lng, lat, r)) % 2 == 1


def distance_to_rings_m(lng: float, lat: float, rings: List[Ring]) -> float:
    kx, ky = 111320.0 * cos(radians(lat)), 110574.0
    px, py, best = lng * kx, lat * ky, float("inf")
    for ring in rings:
        for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
            ax, ay, bx, by = ax * kx, ay * ky, bx * kx, by * ky
            dx, dy = bx - ax, by - ay
            seg = dx * dx + dy * dy
            t = 0.0 if seg == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg))
            best = min(best, ((px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2) ** 0.5)
    return best


def _bbox(rings: List[Ring]) -> List[float]:
    xs = [x for r in rings for x, _ in r]
    ys = [y for r in rings for _, y in r]
    return [min(xs), min(ys), max(xs), max(ys)]


def outer_ring(rings: List[Ring]) -> Ring:
    """Largest ring by bbox area = the shoreline (others are islands)."""
    def area(r: Ring) -> float:
        b = _bbox([r]); return (b[2] - b[0]) * (b[3] - b[1])
    return max(rings, key=area)


# ----------------------------------------------------------------- storage
class USGSWaterbodyStore:
    def __init__(self) -> None:
        self._pg_url = os.getenv("DATABASE_URL")
        self._use_pg = bool(self._pg_url and self._pg_url.startswith("postgres"))
        if self._use_pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg_url, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute("""
                    CREATE TABLE IF NOT EXISTS usgs_waterbodies (
                        usgs_id TEXT PRIMARY KEY,
                        name TEXT,
                        rings JSONB NOT NULL,
                        bbox JSONB NOT NULL,
                        area_acres REAL,
                        elevation_ft REAL,
                        fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )""")
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = os.path.join(base, "usgs_waterbodies.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute("""CREATE TABLE IF NOT EXISTS usgs_waterbodies (
                    usgs_id TEXT PRIMARY KEY, name TEXT, rings TEXT NOT NULL, bbox TEXT NOT NULL,
                    area_acres REAL, elevation_ft REAL, fetched_at REAL)""")

    def _rows(self, sql_pg: str, sql_lite: str, args: tuple) -> List[Dict[str, Any]]:
        if self._use_pg:
            with self._connect() as conn:
                return [dict(r) for r in conn.execute(sql_pg, args).fetchall()]
        with sqlite3.connect(self._path) as conn:
            conn.row_factory = sqlite3.Row
            return [dict(r) for r in conn.execute(sql_lite, args).fetchall()]

    @staticmethod
    def _decode(row: Dict[str, Any]) -> Dict[str, Any]:
        for k in ("rings", "bbox"):
            if isinstance(row.get(k), str):
                row[k] = json.loads(row[k])
        row["rings"] = [[tuple(p) for p in r] for r in row["rings"]]
        return row

    def get(self, usgs_id: str) -> Optional[Dict[str, Any]]:
        rows = self._rows("SELECT * FROM usgs_waterbodies WHERE usgs_id = %s",
                          "SELECT * FROM usgs_waterbodies WHERE usgs_id = ?", (usgs_id,))
        return self._decode(rows[0]) if rows else None

    def near(self, lng: float, lat: float, pad_deg: float = 0.01) -> List[Dict[str, Any]]:
        """Stored waterbodies whose bbox (padded ~1 km) contains the point.

        Filtered in SQL on the bbox: loading and decoding every stored shoreline
        on each lookup ran the server out of memory once hundreds were stored."""
        args = (lng + pad_deg, lng - pad_deg, lat + pad_deg, lat - pad_deg)
        rows = self._rows(
            """SELECT * FROM usgs_waterbodies
               WHERE (bbox->>0)::float <= %s AND (bbox->>2)::float >= %s
                 AND (bbox->>1)::float <= %s AND (bbox->>3)::float >= %s""",
            """SELECT * FROM usgs_waterbodies
               WHERE json_extract(bbox, '$[0]') <= ? AND json_extract(bbox, '$[2]') >= ?
                 AND json_extract(bbox, '$[1]') <= ? AND json_extract(bbox, '$[3]') >= ?""",
            args)
        return [self._decode(r) for r in rows]

    def put(self, wb: Dict[str, Any]) -> None:
        args = (wb["usgs_id"], wb.get("name"), json.dumps(wb["rings"]), json.dumps(wb["bbox"]),
                wb.get("area_acres"), wb.get("elevation_ft"))
        if self._use_pg:
            with self._connect() as conn:
                conn.execute("""INSERT INTO usgs_waterbodies (usgs_id, name, rings, bbox, area_acres, elevation_ft)
                                VALUES (%s, %s, %s::jsonb, %s::jsonb, %s, %s)
                                ON CONFLICT (usgs_id) DO UPDATE SET name = EXCLUDED.name, rings = EXCLUDED.rings,
                                  bbox = EXCLUDED.bbox, area_acres = EXCLUDED.area_acres,
                                  elevation_ft = EXCLUDED.elevation_ft, fetched_at = NOW()""", args)
        else:
            with sqlite3.connect(self._path) as conn:
                conn.execute("INSERT OR REPLACE INTO usgs_waterbodies VALUES (?,?,?,?,?,?,?)", args + (time.time(),))


# ----------------------------------------------------------------- lookup
def _parse(feature: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    a = feature.get("attributes") or {}
    rings = (feature.get("geometry") or {}).get("rings") or []
    if not rings or int(a.get("FTYPE") or 0) not in LAKE_FTYPES:
        return None
    rings = [[(round(x, 6), round(y, 6)) for x, y in r] for r in rings]
    elev_m = a.get("ELEVATION")
    return {
        "usgs_id": str(a.get("PERMANENT_IDENTIFIER")),
        "name": a.get("GNIS_NAME") or None,
        "rings": rings,
        "bbox": _bbox(rings),
        "area_acres": round(float(a.get("AREASQKM") or 0) * 1_000_000 / SQM_PER_ACRE, 1),
        "elevation_ft": round(float(elev_m) * 3.28084, 1) if elev_m not in (None, -9998) else None,
    }


async def _query_usgs(lng: float, lat: float, distance_m: int = 0) -> List[Dict[str, Any]]:
    params = {
        "geometry": f"{lng},{lat}", "geometryType": "esriGeometryPoint", "inSR": 4326,
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "PERMANENT_IDENTIFIER,GNIS_NAME,AREASQKM,ELEVATION,FTYPE",
        "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": SIMPLIFY_DEG,
        "geometryPrecision": 6, "f": "json",
    }
    if distance_m:
        params.update({"distance": distance_m, "units": "esriSRUnit_Meter"})
    async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_S) as client:
        resp = await client.get(NHD_WATERBODY_QUERY, params=params)
    resp.raise_for_status()
    return [wb for wb in (_parse(f) for f in resp.json().get("features") or []) if wb]


def _match(lng: float, lat: float, candidates: List[Dict[str, Any]], buffer_m: float) -> Optional[Dict[str, Any]]:
    inside = [wb for wb in candidates if point_in_waterbody(lng, lat, wb["rings"])]
    if inside:  # nested waterbodies are rare; prefer the smallest that contains the point
        return min(inside, key=lambda wb: wb.get("area_acres") or 0)
    scored = [(distance_to_rings_m(lng, lat, wb["rings"]), wb) for wb in candidates]
    scored = [(d, wb) for d, wb in scored if d <= buffer_m]
    return min(scored, key=lambda x: x[0])[1] if scored else None


async def find_waterbody(lat: float, lng: float, buffer_m: float = BANK_BUFFER_M,
                         store: Optional[USGSWaterbodyStore] = None) -> Optional[Dict[str, Any]]:
    """Waterbody containing the point, or within buffer_m of its shoreline. Stored
    waterbodies are checked first; USGS is queried only on a miss. Never raises."""
    store = store or USGSWaterbodyStore()
    try:
        hit = _match(lng, lat, store.near(lng, lat), buffer_m)
        if hit:
            return {**hit, "source": "stored"}
        found = await _query_usgs(lng, lat)
        if not found and buffer_m:
            found = await _query_usgs(lng, lat, distance_m=int(buffer_m))
        for wb in found:
            store.put(wb)
        hit = _match(lng, lat, found, buffer_m)
        return {**hit, "source": "usgs"} if hit else None
    except Exception as e:
        print(f"[USGS lakes] lookup failed at {lat},{lng}: {type(e).__name__}: {e}")
        return None
