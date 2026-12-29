# apps/api/app/services/usgs_water.py
"""
Measured water temperature from nearby USGS gauges.

Plans pick their temperature band from water temperature, which was only ever
estimated from air temperatures. Where a USGS gauge on nearby water reports a
live reading, use that instead and say where it came from.

Data: USGS NWIS instantaneous values, parameter 00010 (water temperature, °C).
USGS data is U.S. public domain (credit appreciated, not required).
API: https://waterservices.usgs.gov/nwis/iv/
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from math import asin, cos, radians, sin, sqrt
from typing import Any, Dict, List, Optional, Tuple

import httpx

NWIS_IV_URL = "https://waterservices.usgs.gov/nwis/iv/"

MAX_DISTANCE_KM = 5.0        # farther gauges are too likely to be on different water
MAX_AGE_HOURS = 3.0          # gauges report every 15-60 min; older means offline
SEARCH_RADIUS_DEG = 0.1      # bounding box half-width (~11 km) for the NWIS query
REQUEST_TIMEOUT_S = 4.0      # never let USGS slow down plan generation
CACHE_TTL_S = 20 * 60
CACHE_GRID_DEG = 0.02        # ~2 km cells

# (lat_cell, lon_cell) -> (expires_at, raw NWIS payload). The payload, not a picked
# result, is cached so distance and the 5 km limit are always from the caller's point.
_cache: Dict[tuple, tuple] = {}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * asin(sqrt(a))


def _parse_time(value: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def pick_nearest_reading(payload: Dict[str, Any], lat: float, lon: float,
                         now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """Choose the closest fresh, valid water-temperature reading from an NWIS response."""
    readings = fresh_readings(payload, lat, lon, now)
    return readings[0] if readings else None


def fresh_readings(payload: Dict[str, Any], lat: float, lon: float,
                   now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """All fresh, valid readings within MAX_DISTANCE_KM, nearest first (one per site)."""
    now = now or datetime.now(timezone.utc)
    found: List[Dict[str, Any]] = []

    series_list: List[Dict[str, Any]] = (payload.get("value") or {}).get("timeSeries") or []
    for series in series_list:
        try:
            info = series["sourceInfo"]
            geo = info["geoLocation"]["geogLocation"]
            site_lat, site_lon = float(geo["latitude"]), float(geo["longitude"])
            variable = series.get("variable") or {}
            no_data = (variable.get("noDataValue"))
            values = (series.get("values") or [{}])[0].get("value") or []
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        if not values:
            continue

        latest = values[-1]
        observed = _parse_time(latest.get("dateTime"))
        try:
            temp_c = float(latest.get("value"))
        except (TypeError, ValueError):
            continue
        if observed is None or (no_data is not None and temp_c == float(no_data)):
            continue
        if not (-1.0 <= temp_c <= 40.0):  # sensor glitch / not water
            continue
        age_h = (now - observed).total_seconds() / 3600
        if age_h < 0 or age_h > MAX_AGE_HOURS:
            continue

        distance_km = _haversine_km(lat, lon, site_lat, site_lon)
        if distance_km > MAX_DISTANCE_KM:
            continue

        site_code = (info.get("siteCode") or [{}])[0].get("value")
        found.append({
            "water_temp_c": round(temp_c, 1),
            "water_temp_f": round(temp_c * 9 / 5 + 32, 1),
            "site_id": site_code,
            "site_name": (info.get("siteName") or "").title(),
            "distance_km": round(distance_km, 2),
            "observed_at": observed.isoformat(),
            "age_minutes": int(age_h * 60),
            "site_lat": site_lat,
            "site_lng": site_lon,
        })
    found.sort(key=lambda r: r["distance_km"])
    return found


GAUGE_SHORE_BUFFER_M = 100   # gauges on the lake sit in/at the water; inflow creeks don't


async def _same_water(lat: float, lon: float):
    """Predicate (gauge_lat, gauge_lng) -> bool: is the gauge on the water at (lat, lon)?

    Distance alone isn't enough: Browns Mill Lake's nearest gauge (≤ 5 km) is on
    Pole Bridge Creek. Uses the official USGS shoreline at the point; where USGS
    has none (Hard Labor Creek Reservoir, built 2019), the gauge must resolve to
    the same catalog lake. Otherwise no gauge counts and the plan keeps the estimate."""
    import asyncio
    try:
        from app.services.usgs_lakes import distance_to_rings_m, find_waterbody, point_in_waterbody
        wb = await asyncio.wait_for(find_waterbody(lat, lon), timeout=5.0)
    except Exception:
        wb = None
    if wb:
        rings = wb["rings"]
        return lambda glat, glng: (point_in_waterbody(glng, glat, rings)
                                   or distance_to_rings_m(glng, glat, rings) <= GAUGE_SHORE_BUFFER_M)
    try:
        from app.routes.lakes import find_known_lake_by_proximity
        here = (find_known_lake_by_proximity(lat, lon, 1.0) or {}).get("name")
    except Exception:
        here = None
    if not here:
        return lambda glat, glng: False

    def same_catalog_lake(glat: float, glng: float) -> bool:
        there = (find_known_lake_by_proximity(glat, glng, 0.3) or {}).get("name")
        return there == here
    return same_catalog_lake


async def get_measured_water_temp(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    """Nearest live USGS water temperature within MAX_DISTANCE_KM, or None.
    Never raises: any failure means 'no measurement', and callers keep the estimate."""
    lat_cell, lon_cell = round(lat / CACHE_GRID_DEG), round(lon / CACHE_GRID_DEG)
    key = (lat_cell, lon_cell)
    cached = _cache.get(key)
    if cached and cached[0] > time.time():
        return await _first_on_same_water(cached[1], lat, lon)

    # Query around the cell center (box half-width 0.1° >> cell size 0.02°), so any
    # caller in this cell is covered out to MAX_DISTANCE_KM.
    c_lat, c_lon = lat_cell * CACHE_GRID_DEG, lon_cell * CACHE_GRID_DEG
    bbox = ",".join(f"{v:.4f}" for v in (
        c_lon - SEARCH_RADIUS_DEG, c_lat - SEARCH_RADIUS_DEG,
        c_lon + SEARCH_RADIUS_DEG, c_lat + SEARCH_RADIUS_DEG,
    ))
    params = {"format": "json", "bBox": bbox, "parameterCd": "00010", "siteStatus": "active"}

    payload: Dict[str, Any] = {}
    try:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_S) as client:
            resp = await client.get(NWIS_IV_URL, params=params)
        if resp.status_code == 200:
            payload = resp.json()
        elif resp.status_code != 404:  # 404 = no sites in the box
            print(f"[USGS] water temp lookup HTTP {resp.status_code}")
            return None  # don't cache unexpected errors
    except Exception as e:
        print(f"[USGS] water temp lookup failed: {type(e).__name__}: {e}")
        return None  # don't cache transient failures

    _cache[key] = (time.time() + CACHE_TTL_S, payload)
    return await _first_on_same_water(payload, lat, lon)


async def _first_on_same_water(payload: Dict[str, Any], lat: float, lon: float) -> Optional[Dict[str, Any]]:
    readings = fresh_readings(payload, lat, lon)
    if not readings:
        return None  # common case: no gauge nearby, no extra lookups
    on_water = await _same_water(lat, lon)
    for r in readings:
        if on_water(r["site_lat"], r["site_lng"]):
            return r
    return None


async def apply_measured_water_temp(snapshot: Dict[str, Any], lat: float, lon: float) -> Dict[str, Any]:
    """Add water_temp_f (measured if available, else the estimate) and its source."""
    estimate = snapshot.get("estimated_water_temp_f")
    measured = await get_measured_water_temp(lat, lon)

    if measured:
        snapshot["water_temp_f"] = measured["water_temp_f"]
        snapshot["water_temp_source"] = {"type": "usgs", **measured}
        old = snapshot.get("forecast_narrative")
        if isinstance(old, str) and estimate is not None:
            snapshot["forecast_narrative"] = old.replace(
                f"ESTIMATED WATER TEMP: {estimate}°F (based on 5-day air temp trend).",
                f"MEASURED WATER TEMP: {measured['water_temp_f']}°F "
                f"(USGS gauge {measured['distance_km']} km away, {measured['age_minutes']} min ago; "
                f"air-based estimate was {estimate}°F).",
            )
    else:
        snapshot["water_temp_f"] = estimate
        snapshot["water_temp_source"] = {"type": "estimate", "basis": "5-day air temperature trend"}
    return snapshot


_series_cache: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}


async def get_water_temp_series(site_id: str, hours: int = 4) -> List[Dict[str, Any]]:
    """Recent readings from one USGS gauge, oldest first: [{at, water_temp_f}]. Empty when the
    gauge has nothing recent. Never raises (a missing trend is fine; a crash is not)."""
    if not site_id:
        return []
    key = f"{site_id}|{hours}"
    hit = _series_cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    params = {"format": "json", "sites": site_id, "parameterCd": "00010", "period": f"PT{int(hours)}H"}
    out: List[Dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_S) as client:
            resp = await client.get(NWIS_IV_URL, params=params)
        if resp.status_code != 200:
            return []
        for series in (resp.json().get("value") or {}).get("timeSeries") or []:
            no_data = (series.get("variable") or {}).get("noDataValue")
            for v in (series.get("values") or [{}])[0].get("value") or []:
                try:
                    c = float(v.get("value"))
                except (TypeError, ValueError):
                    continue
                if (no_data is not None and c == float(no_data)) or not (-1.0 <= c <= 40.0):
                    continue
                at = _parse_time(v.get("dateTime"))
                if at:
                    out.append({"at": at.isoformat(), "water_temp_f": round(c * 9 / 5 + 32, 1)})
            break   # one sensor series is enough
    except Exception as e:
        print(f"[USGS] series lookup failed: {type(e).__name__}: {e}")
        return []
    out.sort(key=lambda r: r["at"])
    _series_cache[key] = (time.time() + CACHE_TTL_S, out)
    return out
