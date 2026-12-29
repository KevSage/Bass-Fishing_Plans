# apps/api/app/services/catch_weather.py
"""
Weather and water temperature AT THE TIME OF A CATCH.

Why this exists: the app used to look up the weather for an imported photo and,
if that lookup failed, silently saved *today's* weather on a months-old catch.
Nothing recorded which happened, so stored catch weather could not be trusted.

Now every catch says where its weather came from (`weather_source`):
  'backfill'  the server fetched OpenWeather history for the catch's own time
              (done for every new catch, and by the admin backfill)
  'manual'    the angler typed/edited the conditions; never overwritten
  'live' / 'history'  reserved for app-fetched values (accepted, trusted)
  NULL        legacy row or not yet filled: unknown, may be wrong

Water temperature is only stored when a USGS gauge measured it ON THE SAME
WATER as the catch (`water_temp_source='usgs:<site id>'`); never estimated.
Distance alone is not enough: Browns Mill Lake's nearest gauge (≤ 5 km) is on
Pole Bridge Creek, whose temperature says little about the lake. A gauge counts
only if its own location matches the catch's lake (catalog or the angler's
custom lake), using the same matching that assigns catches to lakes.

The catch's date/time are the angler's local wall clock. OpenWeather returns
the location's UTC offset for the requested day (DST-aware), so the first call
discovers the offset and a second call fetches the exact hour if needed.
"""

from __future__ import annotations

import asyncio
import os
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

import httpx

from app.services.usgs_water import _haversine_km, MAX_DISTANCE_KM

OW_TIMEMACHINE_URL = "https://api.openweathermap.org/data/3.0/onecall/timemachine"
# Historical queries are served from the nwis host (the waterservices host 301s there).
NWIS_HISTORY_URL = "https://nwis.waterservices.usgs.gov/nwis/iv/"
TRUSTED_SOURCES = {"live", "history", "backfill", "manual"}
APP_SOURCES = ("live", "history", "manual")   # values a client may claim
WATER_MAX_GAP_H = 1.5        # use a gauge reading only if within 1.5 h of the catch
TIMEOUT_S = 10.0


def _cardinal(deg: Optional[float]) -> Optional[str]:
    if deg is None:
        return None
    dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
            "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
    return dirs[int((float(deg) + 11.25) // 22.5) % 16]


def _local_naive(date: str, time: Optional[str]) -> datetime:
    t = (time or "12:00:00")[:8]
    if len(t) == 5:
        t += ":00"
    return datetime.fromisoformat(f"{date}T{t}")


async def _timemachine(client: httpx.AsyncClient, lat: float, lng: float, dt: int, key: str) -> Optional[dict]:
    resp = await client.get(OW_TIMEMACHINE_URL, params={
        "lat": lat, "lon": lng, "dt": dt, "appid": key, "units": "imperial",
    })
    if resp.status_code != 200:
        print(f"[CatchWeather] OpenWeather history HTTP {resp.status_code}")
        return None
    return resp.json()


async def fetch_weather_at(lat: float, lng: float, date: str, time: Optional[str]) -> Optional[Dict]:
    """Air weather at the catch's local date/time, or None. Never raises."""
    key = os.getenv("OPENWEATHER_API_KEY")
    if not key:
        return None
    naive = _local_naive(date, time)
    guess = int(naive.replace(tzinfo=timezone.utc).timestamp())
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
            data = await _timemachine(client, lat, lng, guess, key)
            if not data:
                return None
            offset = int(data.get("timezone_offset") or 0)
            if offset:
                data = await _timemachine(client, lat, lng, guess - offset, key)
                if not data:
                    return None
    except Exception as e:
        print(f"[CatchWeather] history lookup failed: {type(e).__name__}: {e}")
        return None

    point = (data.get("data") or [None])[0]
    if not point or point.get("temp") is None:
        return None
    w = (point.get("weather") or [{}])[0]
    return {
        "temp": round(float(point["temp"]), 1),
        "wind_speed": round(float(point.get("wind_speed") or 0), 1),
        "wind_direction": _cardinal(point.get("wind_deg")),
        "pressure": point.get("pressure"),
        "sky_condition": w.get("main") or None,
        "utc": datetime.fromtimestamp(int(point["dt"]), tz=timezone.utc),
    }


def _lake_name_at(email: str, lat: float, lng: float) -> Optional[str]:
    from app.services.catch_reresolve import _resolve
    from app.services.custom_lakes import CustomLakeStore
    match = _resolve(email, lat, lng, CustomLakeStore())
    return (match or {}).get("lake_name")


def same_water(email: str, lake_name: Optional[str]):
    """Predicate: does a gauge at (lat, lng) sit on the catch's lake?"""
    want = (lake_name or "").strip().lower()
    cache: Dict = {}

    def ok(glat: float, glng: float) -> bool:
        if not want or want == "unknown water":
            return False  # catch not on a known lake: can't verify the gauge
        key = (round(glat, 4), round(glng, 4))
        if key not in cache:
            name = _lake_name_at(email, glat, glng)
            cache[key] = (name or "").strip().lower() == want
        return cache[key]
    return ok


async def fetch_water_temp_at(lat: float, lng: float, when_utc: datetime, accept=None) -> Optional[Dict]:
    """USGS-measured water temp near the catch time from a gauge ≤ 5 km away that
    `accept(gauge_lat, gauge_lng)` approves (same water), or None."""
    start = (when_utc - timedelta(hours=WATER_MAX_GAP_H)).strftime("%Y-%m-%dT%H:%MZ")
    end = (when_utc + timedelta(hours=WATER_MAX_GAP_H)).strftime("%Y-%m-%dT%H:%MZ")
    bbox = f"{lng - 0.06:.4f},{lat - 0.06:.4f},{lng + 0.06:.4f},{lat + 0.06:.4f}"
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S, follow_redirects=True) as client:
            resp = await client.get(NWIS_HISTORY_URL, params={
                "format": "json", "bBox": bbox, "parameterCd": "00010",
                "startDT": start, "endDT": end,
            })
        if resp.status_code != 200:
            return None  # 404 = no gauges with data in that window
        payload = resp.json()
    except Exception as e:
        print(f"[CatchWeather] USGS history failed: {type(e).__name__}: {e}")
        return None

    best = None
    for series in (payload.get("value") or {}).get("timeSeries") or []:
        try:
            info = series["sourceInfo"]
            geo = info["geoLocation"]["geogLocation"]
            glat, glng = float(geo["latitude"]), float(geo["longitude"])
            dist = _haversine_km(lat, lng, glat, glng)
            no_data = (series.get("variable") or {}).get("noDataValue")
            values = (series.get("values") or [{}])[0].get("value") or []
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        if dist > MAX_DISTANCE_KM:
            continue
        if accept is not None and not accept(glat, glng):
            continue
        for v in values:
            try:
                c = float(v["value"])
                at = datetime.fromisoformat(v["dateTime"])
            except (KeyError, TypeError, ValueError):
                continue
            if (no_data is not None and c == float(no_data)) or not (-1.0 <= c <= 40.0):
                continue
            gap_h = abs((at - when_utc).total_seconds()) / 3600
            score = (dist, gap_h)
            if best is None or score < best[0]:
                site = (info.get("siteCode") or [{}])[0].get("value")
                best = (score, {"water_temp": round(c * 9 / 5 + 32, 1), "water_temp_source": f"usgs:{site}"})
    return best[1] if best else None


async def conditions_for_catch(c, email: Optional[str] = None, water_only: bool = False) -> Dict:
    """Fields to write for one catch: air weather (if not trusted) + measured water temp.

    water_only: retry just the water temp on catches already processed, e.g. after
    a lake gets an accurate (USGS) outline so its gauge now counts as same water."""
    updates: Dict = {}
    if water_only:
        if c.water_temp is not None:
            return updates
    elif c.weather_source == "backfill" or (
        c.weather_source in TRUSTED_SOURCES and c.temp is not None and c.water_temp is not None
    ):
        return updates  # already done (no-gauge catches stay done); don't re-spend API calls
    if c.lat is None or c.lng is None:
        return updates  # no position (saved without GPS): nothing to look up
    weather = await fetch_weather_at(float(c.lat), float(c.lng), c.date, c.time)
    if weather and not water_only and (c.weather_source not in TRUSTED_SOURCES or c.temp is None):
        updates.update({k: weather[k] for k in ("temp", "wind_speed", "wind_direction", "pressure", "sky_condition")})
        updates["weather_source"] = "backfill"
    when = weather["utc"] if weather else None
    if when is not None and c.water_temp is None:
        water = await fetch_water_temp_at(
            float(c.lat), float(c.lng), when, accept=same_water(email or c.email, c.lake_name))
        if water:
            updates.update(water)
    return updates


async def fill_catch_conditions(catch_id: str, email: str) -> None:
    """Background hook after a catch is created/edited. Never raises."""
    from app.services.catches import CatchStore
    try:
        store = CatchStore()
        c = store.get(catch_id, email)
        if not c or c.lat is None:
            return
        updates = await conditions_for_catch(c, email)
        if updates:
            store.update(catch_id, email, **updates)
    except Exception as e:
        print(f"[CatchWeather] fill skipped for {catch_id}: {e}")


async def backfill_catch_conditions(email: str, dry_run: bool = True, limit: int = 15, offset: int = 0,
                                    water_only: bool = False, lake: Optional[str] = None) -> Dict:
    """Re-fetch weather for every catch without trusted weather; add measured water temps.

    Dry run reports how far the stored (legacy) weather is from the historical record,
    which shows how many catches carried the wrong day's weather."""
    from app.services.catches import CatchStore

    store = CatchStore()
    catches = store.list_by_user(email, limit=10_000)
    # 'backfill' rows are finished (incl. ones with no same-water gauge), so a
    # non-dry run shrinks this list; call repeatedly until remaining == 0.
    if water_only:
        # No "done" marker for water: page with offset (dry run or not), optionally one lake.
        pending = [c for c in catches if c.lat is not None and c.water_temp is None and
                   (not lake or (c.lake_name or "").lower() == lake.lower())]
    else:
        pending = [c for c in catches if c.lat is not None and c.weather_source != "backfill" and
                   (c.weather_source not in TRUSTED_SOURCES or c.temp is None or c.water_temp is None)]
    todo = pending[offset:offset + limit]

    sem = asyncio.Semaphore(8)

    async def one(c):
        async with sem:
            return c, await conditions_for_catch(c, email, water_only=water_only)

    results = await asyncio.gather(*[one(c) for c in todo])

    changes: List[Dict] = []
    wrong_weather = 0
    water_found = 0
    for c, upd in results:
        if not upd:
            continue
        temp_delta = None
        if "temp" in upd and c.temp is not None:
            temp_delta = round(float(upd["temp"]) - float(c.temp), 1)
            if abs(temp_delta) >= 5:
                wrong_weather += 1
        if "water_temp" in upd:
            water_found += 1
        changes.append({
            "catch_id": c.id, "date": c.date, "time": c.time, "lake": c.lake_name,
            "stored_temp": c.temp, "historical_temp": upd.get("temp"),
            "temp_delta": temp_delta, "water_temp": upd.get("water_temp"),
            "water_temp_source": upd.get("water_temp_source"),
        })
        if not dry_run:
            store.update(c.id, email, **upd)

    return {
        "dry_run": dry_run,
        "catches": len(catches),
        "checked": len(todo),
        "remaining": (max(0, len(pending) - offset - len(todo)) if (dry_run or water_only)
                      else len(pending) - len(todo)),
        # Applying water_only removes matched catches from the list, so only the
        # unmatched ones in this batch shift the next page.
        "next_offset": (offset + len(todo) if dry_run
                        else offset + len(todo) - len(changes) if water_only else 0),
        "updated": len(changes),
        "stored_temp_off_by_5f_or_more": wrong_weather,
        "measured_water_temps": water_found,
        "changes": changes,
    }


def schedule_fill(background_tasks, catch_id: Optional[str], email: str) -> None:
    """Fill a catch's conditions after the response is sent (FastAPI BackgroundTasks)."""
    if catch_id:
        background_tasks.add_task(fill_catch_conditions, catch_id, email)


def retimed_or_moved(existing, date: Optional[str], time: Optional[str],
                     lat: Optional[float], lng: Optional[float]) -> bool:
    """True if an edit changed when/where the catch happened (stored weather is now stale)."""
    def t5(x):
        return (x or "")[:5]
    return (
        (date is not None and str(date) != str(existing.date))
        or (time is not None and t5(time) != t5(existing.time))
        or _moved(lat, existing.lat)
        or _moved(lng, existing.lng)
    )


def _moved(new: Optional[float], old: Optional[float]) -> bool:
    """A position was added, removed or moved (an unsent value means no change)."""
    if new is None:
        return False
    if old is None:
        return True
    return abs(float(new) - float(old)) > 0.001


def provenance_for_update(existing, req) -> Dict:
    """Extra update fields for an edited catch.

    - App sent fresh weather with a source -> keep that source.
    - Time/place changed without fresh weather -> drop stale weather + water
      temp so the background fill replaces them.
    """
    src = getattr(req, "weather_source", None)
    if src in APP_SOURCES:
        return {"weather_source": src}
    if retimed_or_moved(existing, req.date, req.time, req.lat, req.lng):
        return {"weather_source": None, "water_temp": None, "water_temp_source": None}
    return {}
