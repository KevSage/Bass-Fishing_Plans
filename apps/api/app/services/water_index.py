# apps/api/app/services/water_index.py
"""
The water index: every named public lake/reservoir, from USGS. The base layer
for "which lakes exist" (search, identity); our catalog adds fishing knowledge
on top, and custom lakes cover waters USGS doesn't have (private ponds).

Identity = the lake's USGS GNIS feature id (8 digits, e.g. Bull Sluice Lake =
'00312023'). One GNIS lake can be several NHD polygons (big reservoirs are split
into pieces: up to 29 in Georgia), so the name record, not a polygon, is the lake.

Sources (U.S. public domain):
  - GNIS Domestic Names, per state: name, class (Lake/Reservoir), state, county,
    primary point.  prd-tnm.s3.amazonaws.com/StagedProducts/GeographicNames/
  - NHD waterbodies (MapServer layer 12): polygons, area, joined by GNIS_ID.
NHD was frozen in 2023 (successor: 3DHP), which is why we keep our own copy
instead of querying USGS live for search.

Import: POST /admin/import-water-index {"state": "GA"} (one state per call).
Search: GET /lakes/search?q=...&lat=&lng=
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import sqlite3
import time
import zipfile
from typing import Any, Dict, List, Optional

import httpx

GNIS_URL = ("https://prd-tnm.s3.amazonaws.com/StagedProducts/GeographicNames/"
            "DomesticNames/DomesticNames_{st}_Text.zip")
NHD_QUERY = "https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query"
LAKE_FTYPES = (390, 436)          # 390 lake/pond, 436 reservoir
MIN_ACRES = 5.0                   # smaller named ponds are rarely fished/searched
SQM_PER_ACRE = 4046.8564224
BATCH = 200                       # GNIS ids per NHD query
FRAME_SIMPLIFY_DEG = 0.001        # ~100 m: plenty for a bbox, keeps the import light

STATE_NAMES = {
    "AL": "Alabama", "AZ": "Arizona", "AR": "Arkansas", "CA": "California", "CO": "Colorado",
    "CT": "Connecticut", "DE": "Delaware", "FL": "Florida", "GA": "Georgia", "ID": "Idaho",
    "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas", "KY": "Kentucky",
    "LA": "Louisiana", "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan",
    "MN": "Minnesota", "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska",
    "NV": "Nevada", "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
    "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota",
    "TN": "Tennessee", "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia",
    "WA": "Washington", "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming",
}


# ---------------------------------------------------------------- storage
class WaterIndexStore:
    def __init__(self) -> None:
        self._pg_url = os.getenv("DATABASE_URL")
        self._use_pg = bool(self._pg_url and self._pg_url.startswith("postgres"))
        ddl = """CREATE TABLE IF NOT EXISTS water_index (
            gnis_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            kind TEXT,
            state TEXT NOT NULL,
            county TEXT,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            acres REAL,
            nhd_ids TEXT,
            bbox TEXT,
            updated_at REAL
        )"""
        if self._use_pg:
            import psycopg
            from psycopg.rows import dict_row
            self._connect = lambda: psycopg.connect(self._pg_url, row_factory=dict_row)
            with self._connect() as conn:
                conn.execute(ddl)
                conn.execute("CREATE INDEX IF NOT EXISTS idx_water_index_state ON water_index(state)")
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = os.path.join(base, "water_index.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(ddl)

    def all(self) -> List[Dict[str, Any]]:
        sql = "SELECT * FROM water_index"
        if self._use_pg:
            with self._connect() as conn:
                rows = [dict(r) for r in conn.execute(sql).fetchall()]
        else:
            with sqlite3.connect(self._path) as conn:
                conn.row_factory = sqlite3.Row
                rows = [dict(r) for r in conn.execute(sql).fetchall()]
        for r in rows:
            r["nhd_ids"] = json.loads(r["nhd_ids"]) if r.get("nhd_ids") else []
            r["bbox"] = json.loads(r["bbox"]) if r.get("bbox") else None
        return rows

    def upsert_many(self, rows: List[Dict[str, Any]]) -> None:
        now = time.time()
        args = [(r["gnis_id"], r["name"], r["kind"], r["state"], r["county"], r["lat"], r["lng"],
                 r["acres"], json.dumps(r["nhd_ids"]), json.dumps(r["bbox"]), now) for r in rows]
        if self._use_pg:
            with self._connect() as conn:
                with conn.cursor() as cur:
                    cur.executemany("""
                        INSERT INTO water_index (gnis_id, name, kind, state, county, lat, lng, acres, nhd_ids, bbox, updated_at)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        ON CONFLICT (gnis_id) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind,
                          state=EXCLUDED.state, county=EXCLUDED.county, lat=EXCLUDED.lat, lng=EXCLUDED.lng,
                          acres=EXCLUDED.acres, nhd_ids=EXCLUDED.nhd_ids, bbox=EXCLUDED.bbox,
                          updated_at=EXCLUDED.updated_at""", args)
                conn.commit()
        else:
            with sqlite3.connect(self._path) as conn:
                conn.executemany("INSERT OR REPLACE INTO water_index VALUES (?,?,?,?,?,?,?,?,?,?,?)", args)


# Names anglers use that GNIS doesn't have (GNIS keeps the old name).
# The first alias is shown as the lake's name in search results.
ALIASES: Dict[str, List[str]] = {
    "00320229": ["Randy Poynter Lake"],   # GNIS: Black Shoals Reservoir
    "00336603": ["Fox Lake"],             # GNIS: Boyle Lake Number Five (Charlie Elliott PFA)
}

# In-memory copy for search (a few thousand rows per state). Reloaded after imports.
_cache: Dict[str, Any] = {"rows": None, "loaded_at": 0.0}
CACHE_TTL_S = 6 * 3600


def _rows() -> List[Dict[str, Any]]:
    if _cache["rows"] is None or time.time() - _cache["loaded_at"] > CACHE_TTL_S:
        rows = WaterIndexStore().all()
        for r in rows:
            r["_n"] = core(r["name"])
            r["_alts"] = [core(a) for a in ALIASES.get(r["gnis_id"], [])]
        _cache.update(rows=rows, loaded_at=time.time())
    return _cache["rows"]


def invalidate() -> None:
    _cache["rows"] = None


# ---------------------------------------------------------------- import
def _bbox_of(rings: List[List[List[float]]]) -> Optional[List[float]]:
    xs = [p[0] for r in rings for p in r]
    ys = [p[1] for r in rings for p in r]
    if not xs:
        return None
    return [round(min(xs), 5), round(min(ys), 5), round(max(xs), 5), round(max(ys), 5)]


async def import_state(st: str) -> Dict[str, Any]:
    """Download GNIS names for one state, join NHD polygons, upsert lakes ≥ MIN_ACRES."""
    st = st.upper()
    if st not in STATE_NAMES:
        raise ValueError(f"unknown state {st}")
    t0 = time.time()
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.get(GNIS_URL.format(st=st))
        resp.raise_for_status()
        zf = zipfile.ZipFile(io.BytesIO(resp.content))
        name = next(n for n in zf.namelist() if n.lower().endswith(".txt"))
        text = zf.read(name).decode("utf-8-sig")

        state_name = STATE_NAMES[st]
        names: Dict[str, Dict[str, Any]] = {}
        for r in csv.DictReader(io.StringIO(text), delimiter="|"):
            # Each state file also lists features of neighboring states; keep this state's.
            if r.get("feature_class") not in ("Lake", "Reservoir") or r.get("state_name") != state_name:
                continue
            try:
                lat, lng = float(r["prim_lat_dec"]), float(r["prim_long_dec"])
            except (TypeError, ValueError):
                continue
            if lat == 0 or lng == 0:
                continue
            gid = r["feature_id"].zfill(8)
            names[gid] = {"gnis_id": gid, "name": r["feature_name"].strip(),
                          "kind": r["feature_class"].lower(), "state": st,
                          "county": (r.get("county_name") or "").strip() or None, "lat": lat, "lng": lng}

        pieces: Dict[str, List[Dict[str, Any]]] = {}
        ids = list(names)
        for i in range(0, len(ids), BATCH):
            chunk = ids[i:i + BATCH]
            data = {
                "where": "FTYPE IN (390,436) AND GNIS_ID IN (%s)" % ",".join(f"'{x}'" for x in chunk),
                "outFields": "GNIS_ID,PERMANENT_IDENTIFIER,AREASQKM",
                "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": FRAME_SIMPLIFY_DEG,
                "geometryPrecision": 5, "f": "json",
            }
            for attempt in range(3):
                try:
                    r = await client.post(NHD_QUERY, data=data)
                    r.raise_for_status()
                    feats = r.json().get("features") or []
                    break
                except Exception as e:
                    if attempt == 2:
                        raise RuntimeError(f"NHD query failed for {st}: {e}")
            for f in feats:
                a = f.get("attributes") or {}
                pieces.setdefault(a.get("GNIS_ID"), []).append({
                    "id": str(a.get("PERMANENT_IDENTIFIER")),
                    "acres": float(a.get("AREASQKM") or 0) * 1_000_000 / SQM_PER_ACRE,
                    "rings": (f.get("geometry") or {}).get("rings") or [],
                })

    aliased, by_point_found = await _attach_unmatched(names, pieces)

    rows = []
    for gid, ps in pieces.items():
        if gid not in names:
            continue
        acres = sum(p["acres"] for p in ps)
        if acres < MIN_ACRES:
            continue
        ps.sort(key=lambda p: -p["acres"])
        rows.append({**names[gid], "acres": round(acres, 1), "nhd_ids": [p["id"] for p in ps],
                     "bbox": _bbox_of([ring for p in ps for ring in p["rings"]])})
    WaterIndexStore().upsert_many(rows)
    invalidate()
    return {"state": st, "gnis_lakes": len(names), "with_outline": len(pieces),
            "aliased_same_point": aliased, "matched_by_point": by_point_found,
            "indexed": len(rows), "seconds": round(time.time() - t0, 1)}


async def _attach_unmatched(names: Dict[str, Dict[str, Any]],
                            pieces: Dict[str, List[Dict[str, Any]]]) -> tuple:
    """Second pass for lake names NHD doesn't carry by GNIS id.

    Renamed reservoirs are the big case: NHD labels Chickamauga Lake's polygon
    with its pre-dam name "Dallas Lake" (a different GNIS id, same point).
      a) identical point as a matched name (~10 m) -> share that polygon
      b) otherwise look up an UNNAMED NHD polygon at the point (or within 300 m).
         Named polygons are never taken: a pond's point inside a big lake is a
         sub-feature or an old pre-impoundment name, and it must not inherit
         the whole lake ("Fellowship Lake" inside West Point Lake)."""
    import asyncio

    unmatched = [g for g in names if g not in pieces and "(historical)" not in names[g]["name"].lower()]
    key = lambda n: (round(n["lat"], 4), round(n["lng"], 4))  # ~10 m: GNIS puts renamed lakes at the identical point
    at_point = {key(names[g]): g for g in pieces if g in names}
    aliased = 0
    for g in unmatched:
        src = at_point.get(key(names[g]))
        if src:
            pieces[g] = pieces[src]
            aliased += 1

    remaining = [g for g in unmatched if g not in pieces]
    sem = asyncio.Semaphore(8)
    found = 0

    async def lookup(client: httpx.AsyncClient, g: str):
        n = names[g]
        base = {"geometry": f"{n['lng']},{n['lat']}", "geometryType": "esriGeometryPoint", "inSR": 4326,
                "spatialRel": "esriSpatialRelIntersects", "where": "FTYPE IN (390,436)",
                "outFields": "GNIS_ID,PERMANENT_IDENTIFIER,AREASQKM", "returnGeometry": "true",
                "outSR": 4326, "maxAllowableOffset": FRAME_SIMPLIFY_DEG, "geometryPrecision": 5, "f": "json"}
        async with sem:
            for near in (False, True):
                params = dict(base, **({"distance": 300, "units": "esriSRUnit_Meter"} if near else {}))
                try:
                    r = await client.get(NHD_QUERY, params=params)
                    feats = r.json().get("features") or [] if r.status_code == 200 else []
                except Exception:
                    return None
                feats = [f for f in feats if not (f.get("attributes") or {}).get("GNIS_ID")]
                if feats:
                    return [{"id": str(f["attributes"].get("PERMANENT_IDENTIFIER")),
                             "acres": float(f["attributes"].get("AREASQKM") or 0) * 1_000_000 / SQM_PER_ACRE,
                             "rings": (f.get("geometry") or {}).get("rings") or []} for f in feats]
        return None

    async with httpx.AsyncClient(timeout=30) as client:
        results = await asyncio.gather(*[lookup(client, g) for g in remaining])
    for g, ps in zip(remaining, results):
        if ps:
            pieces[g] = ps
            found += 1
    return aliased, found


# ---------------------------------------------------------------- search
def normalize(s: str) -> str:
    return " ".join("".join(ch if ch.isalnum() else " " for ch in (s or "").lower()).split())


# Generic words don't identify a lake: "lake jackson" and "Jackson Lake" are the
# same search. Matching uses the core name; size and distance break ties.
GENERIC = {"lake", "lakes", "reservoir", "pond", "the", "of"}


def core(s: str) -> str:
    words = [w for w in normalize(s).split() if w not in GENERIC]
    return " ".join(words) or normalize(s)


def _km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2 +
         math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2)
    return 2 * 6371 * math.asin(math.sqrt(a))


def _match_score(q: str, name: str) -> int:
    # Tiers are close on purpose so size can overturn them: an exact-name 18-acre
    # pond must not outrank a 38,000-acre lake whose name contains the word.
    if name == q:
        return 700
    if name.startswith(q):
        return 620
    words = name.split()
    qw = q.split()
    # every query word starts a word in the name ("sidney lan" -> "lake sidney lanier")
    if all(any(w.startswith(x) for w in words) for x in qw):
        return 560
    if q in name:
        return 200
    return 0


def search(q: str, lat: Optional[float] = None, lng: Optional[float] = None,
           limit: int = 8, state: Optional[str] = None) -> List[Dict[str, Any]]:
    qn = core(q)
    if len(qn) < 2:
        return []
    out = []
    for r in _rows():
        if state and r["state"] != state.upper():
            continue
        m = max([_match_score(qn, r["_n"])] + [_match_score(qn, a) for a in r.get("_alts", [])])
        if not m:
            continue
        # Size matters a lot: "lanier" means the 38,000-acre lake, not an 18-acre pond.
        score = m + 140 * math.log10(max(r.get("acres") or 1, 1))  # 10 ac +140, 10,000 ac +560
        dist = None
        if lat is not None and lng is not None:
            dist = _km(lat, lng, r["lat"], r["lng"])
            score += max(0.0, 250 * (1 - dist / 80))               # nearby lakes first
        out.append((score, dist, r))
    out.sort(key=lambda x: -x[0])
    # Several names can share one polygon (old + current reservoir names): keep the best match.
    seen, unique = set(), []
    for item in out:
        first = (item[2].get("nhd_ids") or [item[2]["gnis_id"]])[0]
        if first in seen:
            continue
        seen.add(first)
        unique.append(item)
    out = unique
    return [{
        "gnis_id": r["gnis_id"], "name": (ALIASES.get(r["gnis_id"]) or [r["name"]])[0], "kind": r["kind"], "state": r["state"],
        "county": r["county"], "lat": r["lat"], "lng": r["lng"], "acres": r["acres"],
        "bbox": r["bbox"], "nhd_ids": r["nhd_ids"],
        "distance_km": round(d, 1) if d is not None else None,
    } for _, d, r in out[:limit]]


def get(gnis_id: str) -> Optional[Dict[str, Any]]:
    gid = gnis_id.zfill(8)
    r = next((r for r in _rows() if r["gnis_id"] == gid), None)
    if r and gid in ALIASES:
        r = {**r, "name": ALIASES[gid][0]}
    return r


def stats() -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for r in _rows():
        counts[r["state"]] = counts.get(r["state"], 0) + 1
    return counts
