# apps/api/app/routes/quick_picks.py
"""
GET /mobile-auth/quick-picks: three rule-based lures for a water, today.

For the Lake Home "What to throw today" section (engine/quick_picks.py).
No OpenAI call and no plan credit; the weather snapshot is cached per area
for 10 minutes, so swiping between lakes doesn't multiply weather calls.
Signed-in users only (Clarity token or Clerk session).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Query

from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["quick-picks"])


@router.get("/mobile-auth/quick-picks")
async def get_quick_picks(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    access: str = "boat",
    lake_key: Optional[str] = None,
    lake_name: Optional[str] = None,
    email: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    await authenticated_email(email, authorization, "quick-picks")
    access = access.lower().strip()
    if access not in ("boat", "bank"):
        raise HTTPException(status_code=400, detail="access must be boat or bank")

    from app.engine.quick_picks import quick_picks
    from app.services.weather import get_weather_snapshot

    try:
        weather = await get_weather_snapshot(lat, lon)
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Weather unavailable: {e}")
    result = quick_picks(weather, lat, lon, access=access, lake_name=lake_name)
    return {"lake_key": lake_key, "access": access, **result}
