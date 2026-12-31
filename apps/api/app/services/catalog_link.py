# apps/api/app/services/catalog_link.py
"""
Link each catalog lake to its USGS lake (water index), and match catches
against official USGS shorelines.

The catalog keeps its fishing knowledge (tier, name, city); USGS supplies the
lake's identity and true shoreline. A catalog lake gets `usgs_gnis_id` once it
is linked. Linking is reviewed:

  confident  same core name, catalog point on/near the USGS lake
  probable   partial name match on/near it, or same name a little farther away
  spatial    no name match, but the official shoreline AT the catalog point has
             about the same acreage (NHD calls some reservoirs by old names:
             Falls Lake's polygon is "Brinkley Lake") -> linked by shoreline
  uncertain  shoreline at the point, or name match, but acreage disagrees
  none       no USGS lake nearby (e.g. Hard Labor Creek Reservoir: newer than
             NHD) -> stays catalog-only, nothing changes for it

POST /admin/link-catalog-usgs {dry_run: true} previews; applying links
confident + probable, plus any names passed in `approve`; `reject` skips.

Catch matching (`match_catalog_by_shoreline`) runs BEFORE the existing
bbox/radius matching and only for linked lakes: a point on the water or within
300 m of the official shoreline matches that lake. Anything it doesn't match
falls through to the old logic, so no existing match is lost.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

from app.services import water_index

# Links a person confirmed that the automatic matcher can't make (names and acreage disagree).
# catalog_id -> GNIS id. Applied whenever the catalog loads and kept when links are re-applied.
MANUAL_LINKS: Dict[str, str] = {
    # Kevin, Dec 30 2026: "Parkers Lake is Randy Poynter is Black Shoals Park". The catalog point sits
    # inside GNIS Black Shoals Reservoir (578 ac; catalog says 890), so the matcher said "none" and the
    # app drew the catalog's 16-point trace instead of the official shoreline.
    "parkers-lake-ga": "00320229",
    # Dec 31 2026 (Kevin: "Fox Lake in Mansfield GA" still drew its hand trace). Each catalog trace's box
    # overlaps the official lake's box by 76–98% (IoU), checked against the live water index. Names
    # differ (NHD or dam-inventory naming) or the index id is a newer dam-inventory id the automatic
    # matcher never saw, so these never linked and the app drew the catalog's few-point trace.
    # Charlie Elliott Wildlife Center / Clybel WMA, Mansfield (NHD "Boyle" lakes):
    "fox-lake-ga": "00336603",               # live index already names it Fox Lake (IoU 0.94)
    "margery-lake-ga": "00340050",           # Boyle Murder Lake (0.87)
    "bennet-lake-ga": "00336597",            # Murder Creek Lake (0.87)
    "lower-raleigh-lake-ga": "00336607",     # Boyle Lake Number Four (0.98)
    "dairy-lake-ga": "00336599",             # Boyle Lake Number Three (0.96)
    "shepherd-lake-ga": "00336595",          # Sheppard Lake (0.76)
    # Elsewhere in Georgia:
    "lake-varner-ga": "00337387",            # live name Lake Varner (0.96)
    "hard-labor-creek-lake-ga": "00322024",  # the state park's Lake Rutledge (0.93); not Hard Labor Creek Reservoir
    "cole-reservoir-ga": "02571264",         # Upper Towaliga Reservoir (0.90)
    "lake-juliette-ga": "nid-GA04557",       # (0.95)
    "lake-harding-ga": "01945742",           # Bartletts Ferry Lake, same 4,978 acres
    "lake-summergrove-ga": "nid-GA05504",    # (0.88)
    "lake-redwine-ga": "nid-GA05297",        # (0.89)
    "hollis-g-latham-reservoir-ga": "nid-GA04495",  # Cherokee County Reservoir Lake (0.86)
    "lake-spivey-ga": "nid-GA04533",         # Spivey Lake (0.63, same name)
    # Other states:
    "lake-fork-tx": "nid-TX04388",           # (0.95)
    "lake-st-clair-mi": "01624888",          # (0.90)
    "kentucky-lake-tn": "01269701",          # same name; the catalog trace is coarse (0.49)
    "lake-eufaula-al": "00324814",           # Walter F George Reservoir (0.56)
    "rodman-reservoir-fl": "nid-FL00156",    # Lake Ocklawaha, Rodman's official name
    "clarks-hill-lake-sc": "00335836",       # J. Strom Thurmond Reservoir (indexed under GA)
    "hiwassee-lake-nc": "01016964",          # NHD "Persimmon Lake", found by searching Hiwassee (0.77)
}


def apply_manual_links(lakes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Give confirmed catalog lakes their USGS link (GNIS id and NHD ids) when they lack one."""
    for lake in lakes:
        gnis = MANUAL_LINKS.get(str(lake.get("catalog_id") or ""))
        if not gnis or lake.get("usgs_gnis_id"):
            continue
        lake["usgs_gnis_id"] = gnis
        if not lake.get("usgs_nhd_ids"):
            try:
                row = water_index.get(gnis)
                if row and row.get("nhd_ids"):
                    lake["usgs_nhd_ids"] = list(row["nhd_ids"])
            except Exception as e:   # the index may be unavailable at startup; the GNIS link still works
                print(f"[catalog link] NHD ids for {gnis} unavailable: {e}")
    return lakes


BANK_BUFFER_M = 300
NEAR_KM = 3.0
FAR_KM = 15.0


def _km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2 +
         math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2)
    return 2 * 6371 * math.asin(math.sqrt(a))


def _km_to_bbox(lat: float, lng: float, b: Optional[List[float]]) -> float:
    if not b:
        return float("inf")
    clat = min(max(lat, b[1]), b[3])
    clng = min(max(lng, b[0]), b[2])
    return _km(lat, lng, clat, clng)


def _name_score(a: str, b: str) -> int:
    ca, cb = water_index.core(a), water_index.core(b)
    if ca == cb:
        return 2
    wa, wb = set(ca.split()), set(cb.split())
    if wa and wb and (wa <= wb or wb <= wa):
        return 1
    return 0


def _lake_point(lake: Dict) -> Optional[Tuple[float, float]]:
    lat = lake.get("latitude", lake.get("lat"))
    lng = lake.get("longitude", lake.get("lng"))
    if lat is None or lng is None:
        return None
    return float(lat), float(lng)


def propose_links(lakes: List[Dict]) -> List[Dict[str, Any]]:
    rows = water_index._rows()
    # coarse grid so each catalog lake only scans nearby USGS lakes
    grid: Dict[Tuple[int, int], List[Dict]] = {}
    for r in rows:
        grid.setdefault((int(r["lat"] // 0.5), int(r["lng"] // 0.5)), []).append(r)

    out = []
    for lake in lakes:
        pt = _lake_point(lake)
        item = {"name": lake.get("name"), "state": lake.get("state"), "catalog_acres": lake.get("acres"),
                "current": lake.get("usgs_gnis_id"), "status": "none"}
        if not pt:
            out.append(item)
            continue
        lat, lng = pt
        gy, gx = int(lat // 0.5), int(lng // 0.5)
        cands = [r for dy in (-1, 0, 1) for dx in (-1, 0, 1) for r in grid.get((gy + dy, gx + dx), [])]
        best = None
        for r in cands:
            d = _km_to_bbox(lat, lng, r.get("bbox"))
            if d > FAR_KM:
                continue
            ns = _name_score(lake.get("name") or "", r["name"])
            key = (ns, d <= 0.5, -d, r.get("acres") or 0)
            if best is None or key > best[0]:
                best = (key, r, ns, d)
        if best:
            _, r, ns, d = best
            if ns == 2 and d <= NEAR_KM:
                status = "confident"
            elif (ns == 1 and d <= NEAR_KM) or (ns == 2 and d <= FAR_KM):
                status = "probable"
            else:
                status = "none"
            ca, ua = lake.get("acres") or 0, r.get("acres") or 0
            if status in ("confident", "probable") and ca and ua and max(ca, ua) / max(min(ca, ua), 1) > 8:
                status = "uncertain"  # e.g. a pond named like a big reservoir
            if status != "none":
                item.update(status=status, gnis_id=r["gnis_id"], usgs_name=r["name"], usgs_state=r["state"],
                            usgs_acres=r.get("acres"), km=round(d, 2))
        out.append(item)
    return out


SPATIAL_ACRE_RATIO = 1.6


async def add_spatial_links(lakes: List[Dict], proposals: List[Dict]) -> None:
    """For lakes without a name link, use the NHD shoreline at the catalog point."""
    import asyncio
    from app.services.usgs_lakes import USGSWaterbodyStore, _query_usgs, point_in_waterbody, distance_to_rings_m

    store = USGSWaterbodyStore()
    sem = asyncio.Semaphore(8)

    async def one(lake: Dict, p: Dict):
        pt = _lake_point(lake)
        if not pt:
            return
        lat, lng = pt
        async with sem:
            try:
                found = await _query_usgs(lng, lat) or await _query_usgs(lng, lat, distance_m=BANK_BUFFER_M)
            except Exception:
                return
        if not found:
            return
        inside = [wb for wb in found if point_in_waterbody(lng, lat, wb["rings"])]
        pool = inside or [wb for wb in found if distance_to_rings_m(lng, lat, wb["rings"]) <= BANK_BUFFER_M]
        if not pool:
            return
        wb = max(pool, key=lambda w: w.get("area_acres") or 0)
        store.put(wb)
        ca, ua = lake.get("acres") or 0, wb.get("area_acres") or 0
        ratio = max(ca, ua) / max(min(ca, ua), 1) if ca and ua else None
        # Unnamed polygon or same name: acreage within 60%. A polygon with a DIFFERENT
        # name may be a neighboring lake (Lake Spivey vs Lake Jodeco), so it auto-links
        # only when sizes agree within 20% (Lake Harding = Bartletts Ferry Lake).
        nhd_name = wb.get("name")
        same_or_unnamed = not nhd_name or water_index.core(nhd_name) == water_index.core(lake.get("name") or "")
        limit = SPATIAL_ACRE_RATIO if same_or_unnamed else 1.2
        p.update(status="spatial" if (ratio is not None and ratio <= limit) else "uncertain",
                 nhd_ids=[wb["usgs_id"]], usgs_name=wb.get("name"), usgs_acres=ua, km=0.0, gnis_id=None,
                 via="shoreline at catalog point")

    todo = [(l, p) for l, p in zip(lakes, proposals) if p["status"] not in ("confident", "probable")]
    await asyncio.gather(*[one(l, p) for l, p in todo])


# ------------------------------------------------------------- shoreline match
# Memory: shorelines are big (Lake St. Clair, Mead, Lanier: tens of thousands of
# points). Holding every linked lake's rings in memory crashed the server
# (Nov 28, 2026). Keep only (lake, nhd_ids, bbox) per linked lake, and load
# rings from the DB just for lakes whose bbox contains the point, with a
# small LRU so repeated matches on the same lake are cheap.
_shore_cache: Dict[str, Any] = {"version": None, "entries": []}
SHORE_LRU = 6
_rings_lru: "Dict[Tuple[str, ...], List]" = {}


def _entries(lakes: List[Dict], version: str) -> List[Tuple[Dict, List[str], List[float]]]:
    """[(catalog lake, nhd_ids, bbox)] for linked lakes. No geometry loaded here."""
    if _shore_cache["version"] == version:
        return _shore_cache["entries"]
    entries = []
    for lake in lakes:
        nhd_ids = lake.get("usgs_nhd_ids")
        row = water_index.get(lake["usgs_gnis_id"]) if lake.get("usgs_gnis_id") else None
        if not nhd_ids and row:
            nhd_ids = row.get("nhd_ids")
        if not nhd_ids:
            continue
        bbox = (row or {}).get("bbox") or lake.get("usgs_bbox") or lake.get("bbox")
        if not bbox:
            pt = _lake_point(lake)
            if not pt:
                continue
            bbox = [pt[1] - 0.15, pt[0] - 0.15, pt[1] + 0.15, pt[0] + 0.15]  # ~15 km box
        entries.append((lake, list(nhd_ids), list(bbox)))
    _shore_cache.update(version=version, entries=entries)
    return entries


def _rings(nhd_ids: List[str]) -> List:
    key = tuple(nhd_ids)
    if key in _rings_lru:
        _rings_lru[key] = _rings_lru.pop(key)  # mark most recent
        return _rings_lru[key]
    from app.services.usgs_lakes import USGSWaterbodyStore
    store = USGSWaterbodyStore()
    rings: List = []
    for nid in nhd_ids:
        wb = store.get(nid)
        if wb:
            rings.extend(wb["rings"])
    _rings_lru[key] = rings
    while len(_rings_lru) > SHORE_LRU:
        _rings_lru.pop(next(iter(_rings_lru)))
    return rings


def invalidate_shorelines() -> None:
    _shore_cache["version"] = None
    _rings_lru.clear()


def match_catalog_by_shoreline(lat: float, lng: float, lakes: List[Dict], version: str) -> Optional[Dict]:
    """Linked catalog lake whose official shoreline contains the point (or is within 300 m)."""
    from app.services.usgs_lakes import distance_to_rings_m, point_in_waterbody
    pad = 0.004  # ~400 m: bbox prefilter including the bank buffer
    best = None
    for lake, nhd_ids, b in _entries(lakes, version):
        if not (b[0] - pad <= lng <= b[2] + pad and b[1] - pad <= lat <= b[3] + pad):
            continue
        rings = _rings(nhd_ids)
        if not rings:
            continue
        if point_in_waterbody(lng, lat, rings):
            return lake
        d = distance_to_rings_m(lng, lat, rings)
        if d <= BANK_BUFFER_M and (best is None or d < best[0]):
            best = (d, lake)
    return best[1] if best else None


async def ensure_shorelines(nhd_ids: List[str]) -> int:
    """Download + store official shorelines for these NHD polygons. Returns pieces fetched."""
    import httpx
    from app.services.usgs_lakes import NHD_WATERBODY_QUERY, SIMPLIFY_DEG, USGSWaterbodyStore, _parse

    store = USGSWaterbodyStore()
    missing = [nid for nid in dict.fromkeys(nhd_ids) if not store.get(nid)]
    fetched = 0
    async with httpx.AsyncClient(timeout=60) as client:
        for i in range(0, len(missing), 25):
            ids = ",".join(f"'{x}'" for x in missing[i:i + 25])
            try:
                resp = await client.post(NHD_WATERBODY_QUERY, data={
                    "where": f"PERMANENT_IDENTIFIER IN ({ids})",
                    "outFields": "PERMANENT_IDENTIFIER,GNIS_NAME,AREASQKM,ELEVATION,FTYPE",
                    "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": SIMPLIFY_DEG,
                    "geometryPrecision": 6, "f": "json"})
                resp.raise_for_status()
                for wb in (_parse(f) for f in resp.json().get("features") or []):
                    if wb:
                        store.put(wb)
                        fetched += 1
            except Exception as e:
                print(f"[catalog link] shoreline batch failed: {e}")
    return fetched


async def apply_links(dry_run: bool = True, approve: Optional[List[str]] = None,
                      reject: Optional[List[str]] = None) -> Dict[str, Any]:
    """Preview (dry run) or write usgs_gnis_id onto catalog lakes, then cache their shorelines."""
    from app.routes.lakes import get_known_lakes, invalidate_lakes_cache
    from app.services.lake_catalog import LakeCatalogStore

    approve_set = {a.lower() for a in (approve or [])}
    reject_set = {r.lower() for r in (reject or [])}
    lakes = [dict(l) for l in get_known_lakes()]
    proposals = propose_links(lakes)
    await add_spatial_links(lakes, proposals)

    linked_nhd: List[str] = []
    linked = 0
    for lake, p in zip(lakes, proposals):
        name = (lake.get("name") or "").lower()
        if p.get("gnis_id") and not p.get("nhd_ids"):
            row = water_index.get(p["gnis_id"])
            p["nhd_ids"] = (row or {}).get("nhd_ids") or []
        ok = p["status"] in ("confident", "probable", "spatial") or (p["status"] == "uncertain" and name in approve_set)
        if name in reject_set:
            ok = False
        if not dry_run:
            lake.pop("usgs_gnis_id", None)
            lake.pop("usgs_nhd_ids", None)
        if ok and p.get("nhd_ids"):
            linked += 1
            linked_nhd.extend(p["nhd_ids"])
            if not dry_run:
                if p.get("gnis_id"):
                    lake["usgs_gnis_id"] = p["gnis_id"]
                lake["usgs_nhd_ids"] = p["nhd_ids"]

    counts: Dict[str, int] = {}
    for p in proposals:
        counts[p["status"]] = counts.get(p["status"], 0) + 1

    result: Dict[str, Any] = {"dry_run": dry_run, "catalog_lakes": len(lakes), "by_status": counts,
                              "would_link" if dry_run else "linked": linked,
                              "review": [p for p in proposals if p["status"] in ("uncertain", "probable", "spatial", "none")]}
    if not dry_run:
        apply_manual_links(lakes)
        if not LakeCatalogStore().save(lakes):
            raise RuntimeError("Catalog store unavailable (Postgres not configured)")
        invalidate_lakes_cache()
        invalidate_shorelines()
        result["shoreline_pieces_fetched"] = await ensure_shorelines(linked_nhd)
    return result
