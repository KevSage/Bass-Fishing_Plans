# apps/api/app/services/official_water.py
"""
Official USGS shorelines (NHD waterbody pieces) for a GNIS lake, cached in
usgs_waterbodies so each is fetched from USGS once.

  cached_pieces(gnis)   what's stored now (no network)
  ensure_pieces(gnis)   stored pieces, fetching any missing ones from USGS first
  warm(gnis_ids)        background fill for a few lakes (My Waters, Lake Home)

Used by /lakes/water/{gnis}, My Waters outlines and the admin backfill.
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional


def _lake(gnis_id: str) -> Optional[Dict[str, Any]]:
    from app.services import water_index
    return water_index.get(str(gnis_id))


def cached_pieces(gnis_id: str) -> List[Dict[str, Any]]:
    from app.services.usgs_lakes import USGSWaterbodyStore
    lake = _lake(gnis_id)
    if not lake:
        return []
    store = USGSWaterbodyStore()
    return [p for p in (store.get(i) for i in lake.get("nhd_ids") or []) if p]


async def ensure_pieces(gnis_id: str, timeout: float = 15.0) -> List[Dict[str, Any]]:
    """All NHD pieces for the lake, largest first; fetches missing ones from USGS and caches them."""
    import httpx
    from app.services.usgs_lakes import NHD_WATERBODY_QUERY, SIMPLIFY_DEG, USGSWaterbodyStore, _parse

    lake = _lake(gnis_id)
    if not lake:
        return []
    store = USGSWaterbodyStore()
    pieces = [p for p in (store.get(i) for i in lake["nhd_ids"]) if p]
    if len(pieces) < len(lake["nhd_ids"]):
        try:
            ids = ",".join(f"'{i}'" for i in lake["nhd_ids"])
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(NHD_WATERBODY_QUERY, data={
                    "where": f"PERMANENT_IDENTIFIER IN ({ids})",
                    "outFields": "PERMANENT_IDENTIFIER,GNIS_NAME,AREASQKM,ELEVATION,FTYPE",
                    "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": SIMPLIFY_DEG,
                    "geometryPrecision": 6, "f": "json"})
            resp.raise_for_status()
            fetched = [wb for wb in (_parse(f) for f in resp.json().get("features") or []) if wb]
            for wb in fetched:
                store.put(wb)
            pieces = fetched or pieces
        except Exception as e:
            print(f"[official water] outline fetch failed for {gnis_id}: {e}")
    pieces.sort(key=lambda wb: -(wb.get("area_acres") or 0))
    return pieces


async def warm(gnis_ids: Iterable[str], limit: int = 10) -> Dict[str, int]:
    """Fetch shorelines not cached yet (a few at a time; never raises)."""
    done = failed = 0
    for g in list(dict.fromkeys(str(x) for x in gnis_ids if x))[:limit]:
        try:
            if await ensure_pieces(g):
                done += 1
            else:
                failed += 1
        except Exception:
            failed += 1
    return {"fetched": done, "failed": failed}
