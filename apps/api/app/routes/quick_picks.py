# apps/api/app/routes/quick_picks.py
"""
GET /mobile-auth/quick-picks: three rule-based lures for a water, today.

For the Lake Home "What to throw today" section (engine/quick_picks.py).
No OpenAI call and no plan credit; the weather snapshot is cached per area
for 10 minutes, so swiping between lakes doesn't multiply weather calls.
Signed-in users only (Clarity token or Clerk session).
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Header, HTTPException, Query, Request

from app.services.guest_limit import GuestLimit
from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["quick-picks"])
guest_limit = GuestLimit()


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
                  "humidity", "sunriseTime", "sunsetTime", "uv_index", "visibility_miles", "precipitation_1h")


def _plain_access(access: str) -> str:
    """bank or boat. A kayak fishes the boat's water, so it gets the boat's lures."""
    access = access.lower().strip()
    if access not in ("boat", "bank", "kayak"):
        raise HTTPException(status_code=400, detail="access must be boat, bank or kayak")
    return access


async def _lake_today(lat: float, lon: float, access: str, lake_key: Optional[str], lake_name: Optional[str],
                      pro: bool) -> Dict[str, Any]:
    from datetime import datetime, timezone
    from app.engine.activity import activity_for
    from app.engine.quick_picks import quick_picks
    from app.services.weather import get_weather_snapshot

    access = _plain_access(access)
    rules = "bank" if access == "bank" else "boat"
    try:
        weather = await get_weather_snapshot(lat, lon)
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Weather unavailable: {e}")
    act = activity_for(weather, lat, lon, access=rules)
    if not pro:
        act = {k: v for k, v in act.items() if k != "factors"}
        act["factors_locked"] = True
    picks = quick_picks(weather, lat, lon, access=rules, lake_name=lake_name)
    # Conditions Pro: hour by hour (48 h), the 7-day outlook and the gauge's recent readings.
    # Omitted for free accounts (never blurred).
    if pro:
        from app.engine.activity import daily_outlook
        from app.services.usgs_water import get_water_temp_series
        src = weather.get("water_temp_source") or {}
        hourly = {
            "hourly": weather.get("hourly_series") or weather.get("hourly_forecast") or [],
            "daily": daily_outlook(weather.get("daily_forecast") or [], lat, lon,
                                   int(weather.get("timezone_offset") or 0), rules)[:7],
            "water_trend": await get_water_temp_series(src.get("site_id")) if src.get("type") == "usgs" else [],
        }
    else:
        hourly = {"hourly_locked": True}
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
    from app.services.entitlements import is_pro

    owner = await authenticated_email(email, authorization, "lake-home")
    return await _lake_today(lat, lon, access, lake_key, lake_name, pro=is_pro(owner) if owner else False)


@router.get("/guest/lake-home")
async def guest_lake_home(
    request: Request,
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    access: str = "boat",
    lake_key: Optional[str] = Query(None, max_length=120),
    lake_name: Optional[str] = Query(None, max_length=120),
):
    """The same free answer before anyone signs in (first run: lake, conditions, a starting lure).
    Takes no account and reads none, so a guest can never see an account's data or Pro detail."""
    guest_limit.check(request)
    return await _lake_today(lat, lon, access, lake_key, lake_name, pro=False)


@router.get("/mobile-auth/plan-strategy")
async def plan_strategy(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    start: Optional[str] = None,
    end: Optional[str] = None,
    access: str = "boat",
    clarity: str = "unknown",
    primary: Optional[str] = None,
    pivot: Optional[str] = None,
    lake_key: Optional[str] = None,
    lake_name: Optional[str] = None,
    email: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    """Preview of the target-first strategy a generated plan would be built on (engine/strategy.py):
    targets (identified from the angler's waypoints, else exploratory), primary and pivot lures,
    and checkpoints inside the window. Deterministic: no AI call, no plan credit. Pro.
    start/end are ISO times with an offset; default = now for 4 hours, lake-local."""
    from datetime import date, datetime, timedelta, timezone
    from app.engine.conditions import derive
    from app.engine.quick_picks import PHASE_ALIASES
    from app.engine.strategy import Evidence, Window, select_strategy
    from app.canon.target_definitions import filter_targets_by_access
    from app.services.entitlements import is_pro
    from app.services.weather import get_weather_snapshot
    from app.utils.season_selector import get_season

    owner = await authenticated_email(email, authorization, "plan-strategy")
    if not owner or not is_pro(owner):
        raise HTTPException(status_code=403, detail="Plan strategy is part of Clarity Pro")
    access = access.lower().strip()
    if access not in ("boat", "bank", "kayak"):
        raise HTTPException(status_code=400, detail="access must be boat, bank or kayak")
    clarity = clarity.lower().strip()
    if clarity not in ("clear", "stained", "muddy", "unknown"):
        raise HTTPException(status_code=400, detail="clarity must be clear, stained, muddy or unknown")

    try:
        weather = await get_weather_snapshot(lat, lon)
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Weather unavailable: {e}")
    tz = timezone(timedelta(seconds=int(weather.get("timezone_offset") or 0)))
    try:
        s = datetime.fromisoformat(start).astimezone(tz) if start else datetime.now(tz).replace(second=0, microsecond=0)
        e = datetime.fromisoformat(end).astimezone(tz) if end else s + timedelta(hours=4)
    except ValueError:
        raise HTTPException(status_code=400, detail="start and end must be ISO times")
    if e <= s:
        raise HTTPException(status_code=400, detail="the fishing window must end after it starts")

    phase = PHASE_ALIASES.get(str(get_season(s.date(), lat, lon, weather=weather)).lower(), "")
    c = derive(weather, phase, "boat" if access == "kayak" else access)   # kayak: boat rules, limited travel
    clarity_source = "inferred from recent weather"
    if clarity != "unknown":
        from dataclasses import replace
        c = replace(c, clarity=clarity)
        clarity_source = "you chose it"

    ev = Evidence()
    if lake_key:
        from app.services.waypoints import WaypointStore
        from app.services.catches import CatchStore
        ev.waypoints = [w for w in WaypointStore().list(owner) if w.get("lake_key") == lake_key]
        ev.catch_lures = [x.lure for x in CatchStore().list_by_user(owner, limit=50, lake_key=lake_key) if x.lure]

    try:
        result = select_strategy(c, window=Window(s, e), evidence=ev,
                                 allowed_targets=filter_targets_by_access("bank") if access == "bank" else None,
                                 user_primary=primary, user_pivot=pivot, lake_name=lake_name,
                                 limited_travel=access == "kayak")
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    return {**result, "access": access, "clarity_source": clarity_source,
            "evidence_used": {"waypoints": len(ev.waypoints), "catches": len(ev.catch_lures)}}
