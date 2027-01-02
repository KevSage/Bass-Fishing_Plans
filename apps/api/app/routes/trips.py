# apps/api/app/routes/trips.py
"""
Trips for Journey (History, Waters, Best days) and session recaps
(services/trips.py). Owner-only; Clarity token or Clerk session.

GET /mobile-auth/trips?lake_key=&year=&limit=&offset=
    Trips newest first, plus best days (by catches logged / total weighed)
    for the same selection.
GET /mobile-auth/trips/{trip_id}
    One trip with its catches; session trips add the recorded GPS track
    (thinned for drawing). Inferred trips have no track: none is invented.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException, Query

from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["trips"])

MAX_TRACK_POINTS_OUT = 500


def _thin(track: Any) -> List[Dict[str, float]]:
    pts = [{"lat": float(p["lat"]), "lng": float(p["lng"])} for p in (track or [])
           if isinstance(p, dict) and p.get("lat") is not None and p.get("lng") is not None]
    step = max(1, len(pts) // MAX_TRACK_POINTS_OUT)
    out = pts[::step]
    if pts and out[-1] != pts[-1]:
        out.append(pts[-1])
    return out


@router.get("/mobile-auth/trips")
async def list_trips(
    lake_key: Optional[str] = None,
    year: Optional[int] = None,
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    email: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    owner = await authenticated_email(email, authorization, "trips")
    from app.services.trips import best_days, trips_for

    trips = trips_for(owner)
    if lake_key:
        trips = [t for t in trips if t["lake_key"] == lake_key]
    if year:
        trips = [t for t in trips if t["date"].startswith(f"{year:04d}-")]
    page = trips[offset:offset + limit]
    has_more = offset + len(page) < len(trips)
    from app.services.storage import sign_media
    return {
        "trips": sign_media(page),
        "total": len(trips),
        "has_more": has_more,
        "next_offset": offset + len(page) if has_more else None,
        "best_days": sign_media(best_days(trips)),
        "note": "Logged catches only. Catch times aren't fishing time; recorded time comes from Finder sessions.",
    }


@router.get("/mobile-auth/trips/{trip_id}")
async def get_trip(trip_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "trips")
    from app.services.catches import CatchStore
    from app.services.trips import trips_for

    trip = next((t for t in trips_for(owner) if t["id"] == trip_id), None)
    if not trip:
        raise HTTPException(status_code=404, detail="Trip not found")
    store = CatchStore()
    catches = [asdict(c) for cid in trip["catch_ids"] if (c := store.get(cid, owner))]
    catches.sort(key=lambda c: (str(c["date"]), c.get("time") or ""))
    track: List[Dict[str, float]] = []
    extras: Dict[str, Any] = {"segments": [], "pauses": 0, "conditions": [], "plan_opens": [], "plan_use": None}
    if trip["kind"] == "session":
        from app.services.fishing_sessions import SessionStore
        from app.services.trips import recap_extras
        store = SessionStore()
        s = store.get(trip["session_id"])
        if s and s.get("email") == owner:
            pub = SessionStore._public(s, include_track=True)
            track = _thin(pub.get("track"))
            try:
                extras = recap_extras(owner, trip, catches, pub, store.events(trip["session_id"]))
            except Exception as e:   # the recap still opens with the route and catches
                print(f"[Trips] recap extras failed for {trip_id}: {e}")
    from app.services.storage import sign_media
    return sign_media({**trip, "catches": catches, "track": track, **extras})


@router.get("/mobile-auth/plan-comparisons")
async def get_plan_comparisons(email: Optional[str] = None, lake_key: Optional[str] = None, year: Optional[int] = None,
                               authorization: Optional[str] = Header(None)):
    """Across trips with a plan opened: fish on the primary, the pivot, other lures, or unknown (Pro)."""
    owner = await authenticated_email(email, authorization, "trips")
    from app.services.entitlements import PRO_REQUIRED, is_pro
    if not is_pro(owner):
        raise HTTPException(status_code=403, detail={"code": PRO_REQUIRED, "message": "Plan comparisons are part of Clarity Pro."})
    from app.services.trips import plan_comparisons
    return plan_comparisons(owner, lake_key=lake_key, year=year)
