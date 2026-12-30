# apps/api/app/services/forecast_window.py
"""
The weather a plan should be built on: the forecast for the angler's fishing window, not
whatever the weather is at the moment they tap Generate.

  - Window within the provider's 48 hourly samples: summarized from the hours inside it.
  - Window on a later day (up to 7 days): that day's forecast.
  - Beyond the forecast: refused (the builder only offers covered windows).

Honest by construction: water temperature is today's (measured or estimated) and is
never forecast; the result says which forecast it came from. Pure: no network.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

MAX_DAYS_AHEAD = 7


class OutsideForecast(ValueError):
    pass


def _trend(delta_mb: Optional[float]) -> str:
    if delta_mb is None:
        return "Stable"
    if delta_mb <= -6:
        return "Falling Fast"
    if delta_mb <= -3:
        return "Falling"
    if delta_mb >= 6:
        return "Rising Fast"
    if delta_mb >= 3:
        return "Rising"
    return "Stable"


def _mean(xs: List[float]) -> Optional[float]:
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 1) if xs else None


def weather_for_window(snapshot: Dict[str, Any], start: datetime, end: datetime, now: Optional[datetime] = None) -> Dict[str, Any]:
    """A copy of the snapshot with the window's forecast in the fields plans read."""
    if end <= start:
        raise OutsideForecast("the fishing window must end after it starts")
    tz = timezone(timedelta(seconds=int(snapshot.get("timezone_offset") or 0)))
    now = now or datetime.now(tz)
    if end <= now:
        raise OutsideForecast("that window is already over")
    if start.astimezone(tz).date() > (now.astimezone(tz).date() + timedelta(days=MAX_DAYS_AHEAD)):
        raise OutsideForecast(f"the forecast only covers the next {MAX_DAYS_AHEAD} days")

    w = dict(snapshot)
    s_ts, e_ts = start.timestamp(), end.timestamp()
    hours = [h for h in (snapshot.get("hourly_series") or []) if h.get("t") is not None and s_ts - 1800 <= h["t"] <= e_ts]
    last_hour = max((h["t"] for h in snapshot.get("hourly_series") or [] if h.get("t")), default=None)

    if hours and last_hour is not None and e_ts <= last_hour + 3600:
        temps = [h.get("temp") for h in hours]
        winds = [h.get("wind") for h in hours]
        gusts = [h.get("gust") for h in hours if h.get("gust") is not None]
        rain = [h.get("rain_mm") or 0 for h in hours]
        p_first = next((h.get("pressure_mb") for h in hours if h.get("pressure_mb")), None)
        p_last = next((h.get("pressure_mb") for h in reversed(hours) if h.get("pressure_mb")), None)
        p_now = snapshot.get("pressure_mb")
        sky = Counter(h.get("description") or "" for h in hours).most_common(1)[0][0]
        w.update({
            "temp_f": _mean(temps), "temp_high": max(t for t in temps if t is not None), "temp_low": min(t for t in temps if t is not None),
            "feels_like_f": _mean([h.get("feels") for h in hours]),
            "wind_mph": _mean(winds), "wind_speed": _mean(winds), "wind_gust_mph": max(gusts) if gusts else None,
            "cloud_pct": _mean([h.get("clouds") for h in hours]), "sky_condition": sky, "cloud_cover": sky.lower(),
            "pressure_mb": p_last or p_now,
            # Trend into and through the window, from the pressure now
            "pressure_trend": _trend((p_last - p_now) if (p_last and p_now) else ((p_last - p_first) if (p_last and p_first) else None)),
            "precipitation_1h": max(rain) if rain else 0,
            # The plan's hour-by-hour list is the window's hours, not tonight's
            "hourly_forecast": [{"time": h.get("time"), "temp": h.get("temp"), "icon": h.get("icon", ""),
                                 "description": h.get("description", ""), "wind": h.get("wind"), "pop": h.get("pop", 0)} for h in hours],
            "forecast_window": {"start": start.isoformat(), "end": end.isoformat(), "basis": "hourly forecast", "hours": len(hours)},
        })
    else:
        day = start.astimezone(tz).date()
        daily = snapshot.get("daily_forecast") or []
        idx = next((i for i, d in enumerate(daily) if d.get("t") and datetime.fromtimestamp(d["t"], tz).date() == day), None)
        if idx is None:
            raise OutsideForecast("no forecast for that day yet")
        d, prev = daily[idx], (daily[idx - 1] if idx > 0 else None)
        sky = d.get("description") or ""
        w.update({
            "temp_f": d.get("high"), "temp_high": d.get("high"), "temp_low": d.get("low"),
            "feels_like_f": None, "wind_mph": d.get("wind"), "wind_speed": d.get("wind"), "wind_gust_mph": d.get("gust"),
            "cloud_pct": d.get("clouds"), "sky_condition": sky, "cloud_cover": sky.lower(),
            "pressure_mb": d.get("pressure_mb"),
            "pressure_trend": _trend((d["pressure_mb"] - prev["pressure_mb"]) if (prev and d.get("pressure_mb") and prev.get("pressure_mb")) else None),
            "temp_trend": ("Warming" if prev and d.get("high", 0) - prev.get("high", 0) >= 3
                           else "Cooling" if prev and prev.get("high", 0) - d.get("high", 0) >= 3 else "Stable"),
            "precipitation_1h": 0, "has_recent_rain": bool(prev and (prev.get("rain_mm") or 0) > 0),
            "sunriseTime": d.get("sunrise") or w.get("sunriseTime"), "sunsetTime": d.get("sunset") or w.get("sunsetTime"),
            "hourly_forecast": [],
            "forecast_window": {"start": start.isoformat(), "end": end.isoformat(), "basis": "daily forecast", "hours": None},
        })
    # Light during the window, from that day's own sunrise and sunset (Dec 30 2026: a midnight
    # trip was written as a daytime plan)
    from app.services.window_light import light_for_window
    day = start.astimezone(tz).date()
    d_sun = next((d for d in (snapshot.get("daily_forecast") or [])
                  if d.get("t") and datetime.fromtimestamp(d["t"], tz).date() == day), None) or {}
    sunrise = d_sun.get("sunrise") or w.get("sunriseTime")
    sunset = d_sun.get("sunset") or w.get("sunsetTime")
    w["window_light"] = light_for_window(start.astimezone(tz), end.astimezone(tz), sunrise, sunset)
    # Never forecast water temperature: today's reading or estimate, labelled as such
    w["water_temp_is_today"] = True
    return w
