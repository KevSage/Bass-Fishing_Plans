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


WEATHER_FIELDS = ("temp_f", "feels_like_f", "sky_condition", "cloud_pct", "wind_mph", "wind_gust_mph", "wind_deg",
                  "wind_direction", "pressure_mb", "pressure_trend", "temp_trend", "water_temp_f",
                  "estimated_water_temp_f", "water_temp_source", "sunrise", "sunset", "timezone_offset",
                  "humidity", "sunriseTime", "sunsetTime")


@router.get("/mobile-auth/lake-home")
async def lake_home(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    access: str = "boat",
    lake_key: Optional[str] = None,
    lake_name: Optional[str] = None,
    email: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    """Everything a Lake Home page needs from today's weather, in one request:
    compact conditions (water temp measured or estimated, with source), the
    activity outlook (engine/activity.py) and three Quick Picks. No AI call,
    no plan credit. Free: activity label + short reason. Pro: the factors too."""
    owner = await authenticated_email(email, authorization, "lake-home")
    access = access.lower().strip()
    if access not in ("boat", "bank"):
        raise HTTPException(status_code=400, detail="access must be boat or bank")

    from datetime import datetime, timezone
    from app.engine.activity import activity_for
    from app.engine.quick_picks import quick_picks
    from app.services.entitlements import is_pro
    from app.services.weather import get_weather_snapshot

    try:
        weather = await get_weather_snapshot(lat, lon)
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Weather unavailable: {e}")
    act = activity_for(weather, lat, lon, access=access)
    pro = is_pro(owner) if owner else False
    if not pro:
        act = {k: v for k, v in act.items() if k != "factors"}
        act["factors_locked"] = True
    picks = quick_picks(weather, lat, lon, access=access, lake_name=lake_name)
    # Conditions screen: the hour-by-hour forecast is Pro (omitted for free, never blurred)
    hourly = {"hourly": weather.get("hourly_forecast") or []} if pro else {"hourly_locked": True}
    return {
        **hourly,
        "lake_key": lake_key,
        "access": access,
        "as_of": datetime.now(timezone.utc).isoformat(),   # snapshot is at most 10 minutes old (cached per area)
        "weather": {k: weather.get(k) for k in WEATHER_FIELDS if weather.get(k) is not None},
        "activity": act,
        "picks": picks["picks"],
        "conditions": picks["conditions"],
    }
