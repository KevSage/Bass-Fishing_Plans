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

  - USACE National Inventory of Dams (data/nid_lakes.json, scripts/build_nid_lakes.py):
    reservoir names GNIS lacks. NHD polygons at a dam that carry no GNIS name
    (Lake Juliette, Ross Barnett Reservoir) are indexed under "nid-<NID id>";
    named polygons gain the dam's names as search aliases, and a polygon whose
    GNIS label shares no word with the reservoir's name at the same size is
    renamed (Lake Fork, TX, is labelled "Case Lake" in NHD).

Import: POST /admin/import-water-index {"state": "GA"} (one state, waits) or
        {"states": ["ALL"]} (background; GET /admin/import-water-index/status).
Search: GET /lakes/search?q=...&lat=&lng=

Memory: search keeps every row in RAM (≈700 bytes each with __slots__; all
48 states ≈ 90k rows ≈ 60 MB). A word-prefix index means a search scores only
rows whose words start like the query's, not every row.
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import math
import os
import sqlite3
import sys
import time
import zipfile
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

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
                conn.execute("ALTER TABLE water_index ADD COLUMN IF NOT EXISTS aliases TEXT")
        else:
            base = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")
            os.makedirs(base, exist_ok=True)
            self._path = os.path.join(base, "water_index.sqlite3")
            with sqlite3.connect(self._path) as conn:
                conn.execute(ddl)
                cols = {r[1] for r in conn.execute("PRAGMA table_info(water_index)")}
                if "aliases" not in cols:
                    conn.execute("ALTER TABLE water_index ADD COLUMN aliases TEXT")

    def iter_all(self) -> Iterable[Dict[str, Any]]:
        """Rows one at a time, so loading 90k of them never holds 90k dicts at once."""
        sql = "SELECT * FROM water_index"
        def parse(r: Dict[str, Any]) -> Dict[str, Any]:
            r["nhd_ids"] = json.loads(r["nhd_ids"]) if r.get("nhd_ids") else []
            r["bbox"] = json.loads(r["bbox"]) if r.get("bbox") else None
            r["aliases"] = json.loads(r["aliases"]) if r.get("aliases") else []
            return r
        if self._use_pg:
            with self._connect() as conn:
                for r in conn.execute(sql):
                    yield parse(dict(r))
        else:
            with sqlite3.connect(self._path) as conn:
                conn.row_factory = sqlite3.Row
                for r in conn.execute(sql):
                    yield parse(dict(r))

    def all(self) -> List[Dict[str, Any]]:
        return list(self.iter_all())

    def counts_by_state(self) -> Dict[str, int]:
        """Straight from the database (works across workers, unlike the in-memory copy)."""
        sql = "SELECT state, COUNT(*) AS n FROM water_index GROUP BY state"
        if self._use_pg:
            with self._connect() as conn:
                return {r["state"]: r["n"] for r in conn.execute(sql).fetchall()}
        with sqlite3.connect(self._path) as conn:
            return {s: n for s, n in conn.execute(sql).fetchall()}

    def upsert_many(self, rows: List[Dict[str, Any]]) -> None:
        now = time.time()
        args = [(r["gnis_id"], r["name"], r["kind"], r["state"], r["county"], r["lat"], r["lng"],
                 r["acres"], json.dumps(list(r["nhd_ids"])), json.dumps(r["bbox"]), now,
                 json.dumps(list(r.get("aliases") or [])) if r.get("aliases") else None) for r in rows]
        cols = "gnis_id, name, kind, state, county, lat, lng, acres, nhd_ids, bbox, updated_at, aliases"
        if self._use_pg:
            with self._connect() as conn:
                with conn.cursor() as cur:
                    cur.executemany(f"""
                        INSERT INTO water_index ({cols})
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        ON CONFLICT (gnis_id) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind,
                          state=EXCLUDED.state, county=EXCLUDED.county, lat=EXCLUDED.lat, lng=EXCLUDED.lng,
                          acres=EXCLUDED.acres, nhd_ids=EXCLUDED.nhd_ids, bbox=EXCLUDED.bbox,
                          updated_at=EXCLUDED.updated_at, aliases=EXCLUDED.aliases""", args)
                conn.commit()
        else:
            with sqlite3.connect(self._path) as conn:
                conn.executemany(f"INSERT OR REPLACE INTO water_index ({cols}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", args)


# Names anglers use that GNIS doesn't have (GNIS keeps the old name).
# The first alias is shown as the lake's name in search results.
ALIASES: Dict[str, List[str]] = {
    "00320229": ["Randy Poynter Lake"],   # GNIS: Black Shoals Reservoir
    "00336603": ["Fox Lake"],             # GNIS: Boyle Lake Number Five (Charlie Elliott PFA)
    "00337387": ["Lake Varner"],          # GNIS: Lower Williams Lake (814 ac; NID: Cornish Creek Reservoir)
}
# Searchable only (the GNIS name stays the one shown): local names nobody files officially.
SEARCH_ALIASES: Dict[str, List[str]] = {
    "00335836": ["Clarks Hill Lake"],     # J. Strom Thurmond Reservoir (NID former name: Clark Hill)
    "00324814": ["Lake Eufaula"],         # Walter F George Reservoir (NID spells it "Eufala")
    "00320229": ["Parkers Lake", "Black Shoals Park"],   # Randy Poynter Lake (Kevin, Dec 30 2026: all one lake)
}

FIELDS = ("gnis_id", "name", "kind", "state", "county", "lat", "lng", "acres", "nhd_ids", "bbox", "aliases")


class Row:
    """One indexed lake, kept small: every row of every state lives in RAM for search.
    Reads like the dict it replaced (row["name"], row.get("bbox"), {**row})."""

    __slots__ = FIELDS + ("_n", "_alts")

    def __init__(self, d: Dict[str, Any]) -> None:
        intern = sys.intern
        self.gnis_id = d["gnis_id"]
        self.name = d["name"]
        self.kind = intern(d["kind"]) if d.get("kind") else None
        self.state = intern(d["state"])
        self.county = intern(d["county"]) if d.get("county") else None
        self.lat = d["lat"]
        self.lng = d["lng"]
        self.acres = d.get("acres")
        self.nhd_ids = tuple(d.get("nhd_ids") or ())
        b = d.get("bbox")
        self.bbox = tuple(b) if b else None
        self.aliases = tuple(d.get("aliases") or ())
        shown = ALIASES.get(self.gnis_id, [])
        extra = SEARCH_ALIASES.get(self.gnis_id, [])
        self._n = core(self.name)
        self._alts = tuple(dict.fromkeys(core(a) for a in (*shown, *self.aliases, *extra) if core(a) != self._n))

    def __getitem__(self, k: str) -> Any:
        if k not in FIELDS:
            raise KeyError(k)
        return getattr(self, k)

    def get(self, k: str, default: Any = None) -> Any:
        return getattr(self, k, default) if k in FIELDS else default

    def keys(self) -> Tuple[str, ...]:
        return FIELDS

    def __contains__(self, k: object) -> bool:
        return k in FIELDS

    def to_dict(self) -> Dict[str, Any]:
        return {k: getattr(self, k) for k in FIELDS}


# In-memory copy for search. Reloaded after imports.
_cache: Dict[str, Any] = {"rows": None, "by_id": None, "prefix": None, "loaded_at": 0.0}
CACHE_TTL_S = 6 * 3600


def _words(r: Row) -> Iterable[str]:
    for n in (r._n, *r._alts):
        yield from n.split()


def _build(raw: Iterable[Dict[str, Any]]) -> None:
    rows = [Row(d) for d in raw]
    prefix: Dict[str, List[int]] = {}
    for i, r in enumerate(rows):
        for p in {w[:2] for w in _words(r)}:
            prefix.setdefault(p, []).append(i)
    _cache.update(rows=rows, by_id={r.gnis_id: r for r in rows}, prefix=prefix, loaded_at=time.time())


def _rows() -> List[Row]:
    if _cache["rows"] is None or time.time() - _cache["loaded_at"] > CACHE_TTL_S:
        _build(WaterIndexStore().iter_all())
    return _cache["rows"]


def invalidate() -> None:
    _cache["rows"] = None
    try:  # lake keys map NHD polygons to index rows: rebuild them with the new rows
        from app.services import lake_keys
        lake_keys._cache["keys"] = None
    except Exception:
        pass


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
                     "bbox": _bbox_of([ring for p in ps for ring in p["rings"]]), "aliases": []})

    claimed = {n for r in _rows() if r.state != st for n in r.nhd_ids}   # other states' polygons
    nid = await _attach_nid(st, rows, claimed)
    WaterIndexStore().upsert_many(rows)
    invalidate()
    return {"state": st, "gnis_lakes": len(names), "with_outline": len(pieces),
            "aliased_same_point": aliased, "matched_by_point": by_point_found,
            "indexed": len(rows), **nid, "seconds": round(time.time() - t0, 1)}


# ---------------------------------------------------------------- NID (dam inventory) names
NID_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                        "data", "nid_lakes.json")
NID_RADIUS_M = 600            # the reservoir touches its dam; GNIS points can be far, dams are not
NID_RATIO = (0.5, 2.0)        # NHD polygon acres / NID surface acres (NID is normal pool; NHD a snapshot)


def load_nid(st: Optional[str] = None) -> List[Dict[str, Any]]:
    try:
        with open(NID_PATH) as f:
            lakes = json.load(f)["lakes"]
    except (OSError, ValueError, KeyError):
        return []
    return [l for l in lakes if not st or l["state"] == st]


def _ratio_ok(a: Optional[float], b: Optional[float], bounds: Tuple[float, float]) -> bool:
    return bool(a and b) and bounds[0] <= a / b <= bounds[1]


def pick_polygon(feats: List[Dict[str, Any]], nid_acres: float) -> Optional[Dict[str, Any]]:
    """The NHD polygon at a dam that is this reservoir: within NID_RATIO of the
    dam's listed surface area, closest in size. Small ponds by the dam lose."""
    best, best_err = None, None
    for f in feats:
        a = f.get("acres")
        if not _ratio_ok(a, nid_acres, NID_RATIO):
            continue
        err = abs(math.log(a / nid_acres))
        if best is None or err < best_err:
            best, best_err = f, err
    return best


# Words that tell variants of one name apart without changing which lake it is
VARIANT_WORDS = {"upper", "lower", "north", "south", "east", "west", "middle", "main", "no", "number",
                 "city", "park", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"}


def same_base(a: str, b: str) -> bool:
    """True when two names are spellings or variants of one name ("De Queen Lake" /
    "Dequeen Lake", "Par Pond" / "D.O.E. Savannah River Par Pond Lower", "San Bernard
    Reservoir Number 3" / "... No 1"). Renaming then only trades a good name for a
    worse or ambiguous one, so the dam's name stays a search alias."""
    def base(s: str) -> str:
        return "".join(w for w in core(s).split() if w not in VARIANT_WORDS and not w.isdigit())
    x, y = base(a), base(b)
    if not x:
        return False          # "Lake 2", "Reservoir Number 5": the old name says nothing
    return not y or x in y or y in x


def apply_nid(st: str, rows: List[Dict[str, Any]], claimed: Set[str],
              matches: List[Tuple[Dict[str, Any], Optional[Dict[str, Any]]]]) -> Dict[str, Any]:
    """Fold dam-inventory names into this state's rows (in place). `matches` pairs each
    NID lake with the polygon picked at its dam (or None). Pure: no network.

      - polygon already indexed under an official USGS name: the dam's names become
        search aliases; the shown name never changes (a dam's registered name is often
        not what anglers call the lake: "Lake Toccoa" is Blue Ridge Lake).
      - polygon indexed only because a GNIS point fell inside it (a pond's name on a
        24,700-acre reservoir): the reservoir's name from its dam is shown instead.
      - polygon not indexed at all (no GNIS label, or a label no state indexes):
        a new "nid-<NID id>" lake."""
    by_gid = {r["gnis_id"]: r for r in rows}
    by_nhd = {n: r for r in rows for n in r["nhd_ids"]}
    taken = set(claimed) | set(by_nhd)
    added = aliased = 0
    renamed: List[str] = []
    for lake, poly in matches:
        if not poly:
            continue
        names = [lake["name"], *lake.get("alts", [])]
        row = by_gid.get(poly.get("gnis_id") or "") or by_nhd.get(poly["id"])
        if row:
            mine = {core(row["name"])} | {core(a) for a in row["aliases"]}
            new = [n for n in names if core(n) not in mine]
            if not new:
                continue
            if (row.get("_by_point") and not row.get("_renamed") and core(lake["name"]) in {core(n) for n in new}
                    and not same_base(row["name"], lake["name"])):
                renamed.append(f"{row['name']} -> {lake['name']} ({row['gnis_id']})")
                row["aliases"] = [row["name"], *row["aliases"]]
                row["name"] = lake["name"]
                row["_renamed"] = True     # the largest dam's name wins (nid_lakes.json is sorted by size)
                new = [n for n in new if core(n) != core(lake["name"])]
            row["aliases"] = list(dict.fromkeys([*row["aliases"], *new]))
            aliased += 1
            continue
        if poly["id"] in taken:
            continue   # another state's lake, or already named: never claim it twice
        b = poly.get("bbox")
        lat, lng = ((b[1] + b[3]) / 2, (b[0] + b[2]) / 2) if b else (lake["lat"], lake["lng"])
        row = {"gnis_id": f"nid-{lake['nid']}", "name": lake["name"], "kind": "reservoir", "state": st,
               "county": lake.get("county"), "lat": round(lat, 6), "lng": round(lng, 6),
               "acres": round(poly["acres"], 1), "nhd_ids": [poly["id"]], "bbox": b,
               "aliases": list(lake.get("alts", []))}
        rows.append(row)
        by_gid[row["gnis_id"]] = row
        by_nhd[poly["id"]] = row
        taken.add(poly["id"])
        added += 1
    return {"nid_lakes": len(matches), "nid_added": added, "nid_aliased": aliased, "nid_renamed": renamed}


async def _attach_nid(st: str, rows: List[Dict[str, Any]], claimed: Set[str]) -> Dict[str, Any]:
    lakes = load_nid(st)
    if not lakes:
        return {"nid_lakes": 0, "nid_added": 0, "nid_aliased": 0, "nid_renamed": []}
    sem = asyncio.Semaphore(8)

    async def at_dam(client: httpx.AsyncClient, lake: Dict[str, Any]):
        params = {"geometry": f"{lake['lng']},{lake['lat']}", "geometryType": "esriGeometryPoint", "inSR": 4326,
                  "spatialRel": "esriSpatialRelIntersects", "distance": NID_RADIUS_M, "units": "esriSRUnit_Meter",
                  "where": "FTYPE IN (390,436)", "outFields": "GNIS_ID,PERMANENT_IDENTIFIER,AREASQKM",
                  "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": FRAME_SIMPLIFY_DEG,
                  "geometryPrecision": 5, "f": "json"}
        async with sem:
            for attempt in range(2):
                try:
                    r = await client.get(NHD_QUERY, params=params)
                    if r.status_code == 200:
                        feats = r.json().get("features") or []
                        break
                except Exception:
                    pass
            else:
                return None
        polys = []
        for f in feats:
            a = f.get("attributes") or {}
            rings = (f.get("geometry") or {}).get("rings") or []
            polys.append({"id": str(a.get("PERMANENT_IDENTIFIER")), "gnis_id": a.get("GNIS_ID") or None,
                          "acres": float(a.get("AREASQKM") or 0) * 1_000_000 / SQM_PER_ACRE,
                          "bbox": _bbox_of(rings)})
        return pick_polygon(polys, lake["acres"])

    async with httpx.AsyncClient(timeout=30) as client:
        picks = await asyncio.gather(*[at_dam(client, l) for l in lakes])
    return apply_nid(st, rows, claimed, list(zip(lakes, picks)))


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
            names[g]["_by_point"] = True   # named only because its GNIS point lies in the polygon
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
    rows = _rows()
    st = state.upper() if state else None

    def scored(candidates: Iterable[Row], substring_only: bool = False):
        for r in candidates:
            if st and r.state != st:
                continue
            m = max(_match_score(qn, n) for n in (r._n, *r._alts))
            if not m or (substring_only and m > 200):
                continue
            # Size matters a lot: "lanier" means the 38,000-acre lake, not an 18-acre pond.
            score = m + 140 * math.log10(max(r.acres or 1, 1))     # 10 ac +140, 10,000 ac +560
            dist = None
            if lat is not None and lng is not None:
                dist = _km(lat, lng, r.lat, r.lng)
                score += max(0.0, 250 * (1 - dist / 80))           # nearby lakes first
            yield (score, dist, r)

    # Every tier but "contains" needs each query word to start a word of the name,
    # so only rows sharing those 2-letter word prefixes can score.
    prefix = _cache["prefix"]
    ids: Optional[Set[int]] = None
    for w in qn.split():
        hit = set(prefix.get(w[:2], ()))
        ids = hit if ids is None else ids & hit
    cands = [rows[i] for i in sorted(ids or ())]
    out = list(scored(cands))
    if not out and len(qn) >= 3:     # "anier" -> Lanier: the slow path, only when nothing starts like it
        seen = {id(r) for r in cands}
        out += scored((r for r in rows if id(r) not in seen), substring_only=True)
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
        "gnis_id": r.gnis_id, "name": (ALIASES.get(r.gnis_id) or [r.name])[0], "kind": r.kind, "state": r.state,
        "county": r.county, "lat": r.lat, "lng": r.lng, "acres": r.acres,
        "bbox": list(r.bbox) if r.bbox else None, "nhd_ids": list(r.nhd_ids),
        "distance_km": round(d, 1) if d is not None else None,
    } for _, d, r in out[:limit]]


MI_PER_KM = 0.621371


def nearby(lat: float, lng: float, radius_mi: float = 10, limit: int = 60, min_acres: float = 10) -> List[Dict[str, Any]]:
    """Named lakes within radius_mi of a point, nearest first (straight-line distance to
    the lake's center; not driving distance, access or ramps). Tiny ponds are left out."""
    radius_km = max(0.5, min(float(radius_mi), 150.0)) / MI_PER_KM
    dlat = radius_km / 111.0
    dlng = radius_km / max(0.1, 111.0 * math.cos(math.radians(lat)))
    found = []
    for r in _rows():
        if abs(r.lat - lat) > dlat or abs(r.lng - lng) > dlng or (r.acres or 0) < min_acres:
            continue
        d = _km(lat, lng, r.lat, r.lng)
        if d <= radius_km:
            found.append((d, r))
    found.sort(key=lambda x: x[0])
    seen, out = set(), []
    for d, r in found:
        first = (r.nhd_ids or [r.gnis_id])[0]
        if first in seen:
            continue
        seen.add(first)
        out.append({"gnis_id": r.gnis_id, "name": (ALIASES.get(r.gnis_id) or [r.name])[0], "state": r.state,
                    "county": r.county, "lat": r.lat, "lng": r.lng, "acres": r.acres,
                    "bbox": list(r.bbox) if r.bbox else None, "miles": round(d * MI_PER_KM, 1)})
        if len(out) >= limit:
            break
    return out


def is_index_id(lake_id: Optional[str]) -> bool:
    """A water index id: a GNIS id (up to 8 digits) or a dam-named lake ("nid-GA01234")."""
    s = str(lake_id or "")
    return (s.isdigit() and len(s) <= 8) or (s.startswith("nid-") and len(s) > 4)


def get(gnis_id: str) -> Optional[Dict[str, Any]]:
    gid = str(gnis_id)
    gid = gid.zfill(8) if gid.isdigit() else gid
    _rows()
    r = _cache["by_id"].get(gid)
    if not r:
        return None
    d = r.to_dict()
    d["bbox"] = list(r.bbox) if r.bbox else None
    d["nhd_ids"] = list(r.nhd_ids)
    d["aliases"] = list(r.aliases)
    if gid in ALIASES:
        d["name"] = ALIASES[gid][0]
    return d


def stats() -> Dict[str, int]:
    return WaterIndexStore().counts_by_state()
