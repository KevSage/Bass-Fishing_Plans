# apps/api/app/services/my_waters.py
"""
My Waters: the angler's saved waters, their order, and their home water.

Saved waters live in user_favorite_lakes (one row per water: lake_type +
lake_id, with lake_key). This adds the angler's order (position) and one home
water (is_home), and returns each water ready for display: name, place,
position, bbox for framing a satellite image, and how many of the angler's
catches are on it.

Water types: known (catalog lake), custom (the angler's own lake), usgs (an
official USGS water outside the catalog: GNIS id, or NHD id for unnamed water).

Saving limits for free accounts are unchanged (enforced where waters are added).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional


def _catalog_lake(keys, fav) -> Optional[Dict[str, Any]]:
    key = fav.lake_key or keys.for_row("known", fav.lake_id)
    if key and key.startswith("cat:"):
        return keys.by_cid.get(key[4:])
    hits = keys.by_name.get((fav.lake_id or "").strip().lower()) or []
    return hits[0] if len(hits) == 1 else None


OUTLINE_POINTS = 80   # enough to draw a shoreline over a hero image; keeps the list small


def simplify(anchors: Any) -> Optional[List[List[float]]]:
    """[[lng, lat], ...] with at most OUTLINE_POINTS points, from {'lat','lng'} pins."""
    pts = [[round(float(a["lng"]), 5), round(float(a["lat"]), 5)] for a in (anchors or [])
           if isinstance(a, dict) and a.get("lat") is not None and a.get("lng") is not None]
    if len(pts) < 3:
        return None
    step = max(1, -(-len(pts) // OUTLINE_POINTS))
    return pts[::step]


OFFICIAL_POINTS = 120


def official_outline(gnis_id: Optional[str] = None, nhd_id: Optional[str] = None) -> Optional[List[List[float]]]:
    """The official USGS shoreline, from shorelines already stored on the server
    (no network call here). Largest piece's outer ring, simplified. None if not cached."""
    try:
        from app.services.usgs_lakes import USGSWaterbodyStore, outer_ring
        store = USGSWaterbodyStore()
        ids: List[str] = [nhd_id] if nhd_id else []
        if gnis_id:
            from app.services import water_index
            row = water_index.get(str(gnis_id))
            ids += list((row or {}).get("nhd_ids") or [])
        pieces = [wb for wb in (store.get(i) for i in ids) if wb and wb.get("rings")]
        if not pieces:
            return None
        wb = max(pieces, key=lambda w: w.get("area_acres") or 0)
        ring = outer_ring(wb["rings"])
        step = max(1, -(-len(ring) // OFFICIAL_POINTS))
        pts = [[round(float(x), 5), round(float(y), 5)] for x, y in ring[::step]]
        return pts if len(pts) >= 3 else None
    except Exception:
        return None


def hydrate(email: str, fav, keys, custom_store, counts: Dict[str, int]) -> Optional[Dict[str, Any]]:
    out: Dict[str, Any] = {"lake_type": fav.lake_type, "lake_id": fav.lake_id, "lake_key": fav.lake_key,
                           "position": fav.position, "is_home": fav.is_home, "added_at": fav.added_at}
    if fav.lake_type == "known":
        lake = _catalog_lake(keys, fav)
        if not lake:
            out.update(name=fav.lake_id, missing=True)   # catalog entry renamed/removed: still listed
        else:
            out.update(name=lake.get("name"), city=lake.get("city"), state=lake.get("state"),
                       lat=lake.get("latitude", lake.get("lat")), lng=lake.get("longitude", lake.get("lng")),
                       bbox=lake.get("bbox"), acres=lake.get("acres"), has_outline=bool(lake.get("anchors")),
                       outline=official_outline(gnis_id=lake.get("usgs_gnis_id")) or simplify(lake.get("anchors")))
    elif fav.lake_type == "custom":
        lake = custom_store.get(fav.lake_id, email)
        if not lake:
            return None   # custom lake deleted
        anchors = lake.anchors or []
        bbox = ([min(a["lng"] for a in anchors), min(a["lat"] for a in anchors),
                 max(a["lng"] for a in anchors), max(a["lat"] for a in anchors)] if anchors else None)
        out.update(name=lake.name, city=lake.city, state=lake.state, lat=lake.lat, lng=lake.lng,
                   bbox=bbox, has_outline=bool(anchors), lake_key=fav.lake_key or f"custom:{lake.id}",
                   outline=simplify(anchors))
    else:  # usgs
        from app.services import water_index
        row = water_index.get(fav.lake_id) if fav.lake_id and fav.lake_id.isdigit() and len(fav.lake_id) <= 8 else None
        if row:
            out.update(name=row.get("name"), state=row.get("state"), city=row.get("county"),
                       lat=row.get("lat"), lng=row.get("lng"), bbox=row.get("bbox"), acres=row.get("acres"),
                       has_outline=True, outline=official_outline(gnis_id=fav.lake_id))
        else:
            from app.services.usgs_lakes import USGSWaterbodyStore
            wb = USGSWaterbodyStore().get(fav.lake_id)
            b = (wb or {}).get("bbox")
            out.update(name=(wb or {}).get("name") or "Unnamed water", bbox=b, acres=(wb or {}).get("area_acres"),
                       has_outline=bool(wb), outline=official_outline(nhd_id=fav.lake_id) if wb else None,
                       lat=(b[1] + b[3]) / 2 if b else None, lng=(b[0] + b[2]) / 2 if b else None)
    out["catch_count"] = counts.get(out.get("lake_key") or "", 0)
    return out


def list_waters(email: str) -> Dict[str, Any]:
    from app.services.catches import CatchStore
    from app.services.custom_lakes import CustomLakeStore
    from app.services.lake_keys import current
    from app.services.user_lakes import UserLakeStore

    keys, custom, counts = current(), CustomLakeStore(), CatchStore().counts_by_lake_key(email)
    waters = [w for w in (hydrate(email, f, keys, custom, counts) for f in UserLakeStore().list_by_user(email)) if w]
    home = next((w for w in waters if w["is_home"]), None)
    return {"home": home, "waters": waters, "total": len(waters)}


def _find(email: str, lake_type: str, lake_id: str):
    from app.services.user_lakes import UserLakeStore
    return next((f for f in UserLakeStore().list_by_user(email)
                 if f.lake_type == lake_type and f.lake_id == lake_id), None)


def set_home(email: str, lake_type: Optional[str], lake_id: Optional[str]) -> Dict[str, Any]:
    """Home water must be a saved water (save it first). None/None clears it."""
    from app.services.user_lakes import UserLakeStore
    if lake_id and not _find(email, lake_type, lake_id):
        raise LookupError("Save this water first, then make it your home water.")
    UserLakeStore().set_home(email, lake_id, lake_type)
    return list_waters(email)


def set_order(email: str, items: List[Dict[str, str]]) -> Dict[str, Any]:
    """items: [{lake_type, lake_id}, ...] in display order; unknown items ignored."""
    from app.services.user_lakes import UserLakeStore
    saved = {(f.lake_id, f.lake_type) for f in UserLakeStore().list_by_user(email)}
    ordered, seen = [], set()
    for it in items:
        pair = (str(it.get("lake_id")), str(it.get("lake_type")))
        if pair in saved and pair not in seen:
            ordered.append(pair)
            seen.add(pair)
    UserLakeStore().set_order(email, ordered)
    return list_waters(email)
