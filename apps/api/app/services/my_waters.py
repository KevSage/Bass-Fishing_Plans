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

from typing import Any, Dict, List, Optional, Tuple


def _catalog_lake(keys, fav) -> Optional[Dict[str, Any]]:
    key = fav.lake_key or keys.for_row("known", fav.lake_id)
    if key and key.startswith("cat:"):
        return keys.by_cid.get(key[4:])
    hits = keys.by_name.get((fav.lake_id or "").strip().lower()) or []
    return hits[0] if len(hits) == 1 else None


OUTLINE_POINTS = 300  # shape-preserving (Douglas-Peucker), so creek arms of a detailed trace survive
# A hand trace this detailed was drawn on purpose (Kevin's 500-point Hard Labor Creek shoreline,
# Dec 28 2026): it beats the official USGS outline. Older catalog traces were 6-30 rough points.
CURATED_MIN_POINTS = 60


def _pins(anchors: Any) -> List[Tuple[float, float]]:
    return [(float(a["lng"]), float(a["lat"])) for a in (anchors or [])
            if isinstance(a, dict) and a.get("lat") is not None and a.get("lng") is not None]


def simplify(anchors: Any) -> Optional[List[List[float]]]:
    """[[lng, lat], ...] with at most OUTLINE_POINTS points, from {'lat','lng'} pins, keeping
    the shape (was every Nth point to 80, which blurred detailed traces)."""
    pts = _pins(anchors)
    if len(pts) < 3:
        return None
    return [[round(x, 5), round(y, 5)] for x, y in simplify_shape(pts, OUTLINE_POINTS)]


def is_curated(anchors: Any) -> bool:
    """A detailed hand-traced shoreline (wins over the official outline)."""
    return len(_pins(anchors)) >= CURATED_MIN_POINTS


OFFICIAL_POINTS = 300   # shape-preserving simplification keeps creek arms; still fits a static-map URL


def _rdp(pts: List[Tuple[float, float]], eps: float) -> List[Tuple[float, float]]:
    """Douglas-Peucker on (x, y) points, iterative (no recursion limit on long shorelines)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        norm = (dx * dx + dy * dy) ** 0.5 or 1e-12
        far, idx = 0.0, -1
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - x1) - dx * (pts[i][1] - y1)) / norm
            if d > far:
                far, idx = d, i
        if far > eps and idx > 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def simplify_shape(ring: List[Tuple[float, float]], max_points: int) -> List[Tuple[float, float]]:
    """Fewest-change simplification to at most max_points (tolerance found by bisection)."""
    if len(ring) <= max_points:
        return ring
    # A shoreline is a closed loop (first point == last): split it at the point
    # farthest from the start so each half is an open line Douglas-Peucker can handle.
    x0, y0 = ring[0]
    m = max(range(len(ring)), key=lambda i: (ring[i][0] - x0) ** 2 + (ring[i][1] - y0) ** 2)

    def rdp_loop(eps: float) -> List[Tuple[float, float]]:
        return _rdp(ring[: m + 1], eps)[:-1] + _rdp(ring[m:], eps)

    lo, hi = 0.0, 0.05            # degrees
    best = ring[:: max(1, -(-len(ring) // max_points))]
    for _ in range(18):
        mid = (lo + hi) / 2
        out = rdp_loop(mid)
        if len(out) <= max_points:
            best, hi = out, mid
        else:
            lo = mid
    return best


def official_outline(gnis_id: Optional[str] = None, nhd_id: Optional[str] = None) -> Optional[List[List[float]]]:
    """The official USGS shoreline, from shorelines already stored on the server
    (no network call here). Largest piece's outer ring, simplified. None if not cached."""
    try:
        from app.services.usgs_lakes import USGSWaterbodyStore, outer_ring
        pieces: List[Dict[str, Any]] = []
        if nhd_id:
            wb = USGSWaterbodyStore().get(nhd_id)
            pieces += [wb] if wb else []
        if gnis_id:
            from app.services.official_water import cached_pieces
            pieces += cached_pieces(str(gnis_id))
        pieces = [wb for wb in pieces if wb and wb.get("rings")]
        if not pieces:
            return None
        wb = max(pieces, key=lambda w: w.get("area_acres") or 0)
        ring = [(float(x), float(y)) for x, y in outer_ring(wb["rings"])]
        pts = [[round(x, 5), round(y, 5)] for x, y in simplify_shape(ring, OFFICIAL_POINTS)]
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
                       gnis_id=lake.get("usgs_gnis_id"))
            anchors = lake.get("anchors")
            if is_curated(anchors):
                out.update(outline=simplify(anchors), outline_source="curated")
            else:
                official = official_outline(gnis_id=lake.get("usgs_gnis_id")) if lake.get("usgs_gnis_id") else None
                out.update(outline=official or simplify(anchors),
                           outline_source="official" if official else ("catalog" if anchors else None))
    elif fav.lake_type == "custom":
        lake = custom_store.get(fav.lake_id, email)
        if not lake:
            return None   # custom lake deleted
        anchors = lake.anchors or []
        bbox = ([min(a["lng"] for a in anchors), min(a["lat"] for a in anchors),
                 max(a["lng"] for a in anchors), max(a["lat"] for a in anchors)] if anchors else None)
        out.update(name=lake.name, city=lake.city, state=lake.state, lat=lake.lat, lng=lake.lng,
                   bbox=bbox, has_outline=bool(anchors), lake_key=fav.lake_key or f"custom:{lake.id}",
                   outline=simplify(anchors), outline_source="custom" if len(anchors) >= 3 else None)
    else:  # usgs
        from app.services import water_index
        row = water_index.get(fav.lake_id) if water_index.is_index_id(fav.lake_id) else None
        if row:
            out.update(name=row.get("name"), state=row.get("state"), city=row.get("county"),
                       lat=row.get("lat"), lng=row.get("lng"), bbox=row.get("bbox"), acres=row.get("acres"),
                       has_outline=True, gnis_id=fav.lake_id)
            official = official_outline(gnis_id=fav.lake_id)
            out.update(outline=official, outline_source="official" if official else None)
        else:
            from app.services.usgs_lakes import USGSWaterbodyStore
            wb = USGSWaterbodyStore().get(fav.lake_id)
            b = (wb or {}).get("bbox")
            out.update(name=(wb or {}).get("name") or "Unnamed water", bbox=b, acres=(wb or {}).get("area_acres"),
                       has_outline=bool(wb), outline=official_outline(nhd_id=fav.lake_id) if wb else None,
                       outline_source="official" if wb else None,
                       lat=(b[1] + b[3]) / 2 if b else None, lng=(b[0] + b[2]) / 2 if b else None)
    out["catch_count"] = counts.get(out.get("lake_key") or "", 0)
    return out


def shorelines_to_fetch(waters: List[Dict[str, Any]]) -> List[str]:
    """GNIS ids of saved waters linked to USGS whose official shoreline isn't cached yet."""
    return [str(w["gnis_id"]) for w in waters if w.get("gnis_id") and w.get("outline_source") != "official"]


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
