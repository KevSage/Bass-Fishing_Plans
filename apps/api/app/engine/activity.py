# apps/api/app/engine/activity.py
"""
Activity outlook: a weather-based estimate of how willing bass are likely to be
today, as one of five labels (Defensive, Selective, Opportunistic, Active,
Aggressive) with a 1–10 score.

Same tiers the plan prompt has always asked the model to apply ("FORECAST
SCORING RULES" in llm_plan_service.py), now computed in code: free to run,
the same answer every time for the same conditions, and available on every
Lake Home without generating a plan. Plans can be given this score instead of
inventing their own (Slice 5).

It is an estimate from weather and season, not measured fish activity and not
a probability of catching fish. Callers must label it that way.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from app.engine.conditions import Conditions, derive

VERSION = "activity-2026.12-v1"

TIERS: List[Tuple[int, str]] = [(2, "Defensive"), (4, "Selective"), (6, "Opportunistic"), (8, "Active"), (10, "Aggressive")]
MEANING = {
    "Defensive": "Bass are likely tight to cover and reluctant to move.",
    "Selective": "Bass are likely finicky; precision and patience matter.",
    "Opportunistic": "No strong weather edge either way; bass feed if presented well.",
    "Active": "Conditions favour bass roaming and chasing.",
    "Aggressive": "Strong pre-front setup; reaction bites are likely.",
}
BASE = 5.5


def label_for(score: int) -> str:
    return next(name for top, name in TIERS if score <= top)


def _num(v: Any) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def activity(weather: Dict[str, Any], c: Conditions) -> Dict[str, Any]:
    """Score today's conditions. Returns label, score, a short reason and the factors behind it."""
    factors: List[Tuple[float, str]] = []           # (points, plain-language factor)

    trend = str(weather.get("pressure_trend") or "").lower()
    if "falling fast" in trend:
        factors.append((2.5, "Pressure falling fast ahead of a front"))
    elif "falling" in trend:
        factors.append((1.5, "Pressure falling"))
    elif "rising fast" in trend or "post-front" in trend:
        factors.append((-2.5, "Rising pressure behind a front"))
    elif "rising" in trend:
        factors.append((-1.0, "Pressure rising"))
    pressure = _num(weather.get("pressure_mb"))
    if pressure is not None and pressure > 1025:
        factors.append((-1.0, "High pressure"))

    calm = c.wind_mph < 6
    if c.light == "low_light":
        factors.append((1.0, "Overcast, low light"))
    elif c.light == "bright_sun" and calm:
        factors.append((-1.0, "Bright and calm"))

    if 6 <= c.wind_mph <= 18:
        factors.append((1.0, "Steady wind"))
    elif c.wind_mph > 18:
        factors.append((0.5, "Strong wind"))

    temp_trend = str(weather.get("temp_trend") or "").lower()
    warming = "warming" in temp_trend
    if "cooling rapidly" in temp_trend:
        factors.append((-1.5, "Temperature dropping fast"))
    elif "cooling" in temp_trend:
        factors.append((-0.5, "Cooling"))
    elif "warming rapidly" in temp_trend:
        factors.append((1.0, "Warming quickly"))
    elif warming:
        factors.append((0.5, "Warming"))

    sky = str(weather.get("sky_condition") or "").lower()
    if any(k in sky for k in ("rain", "drizzle")) and "storm" not in sky:
        factors.append((0.5, "Light rain"))
    if weather.get("is_major_period"):
        factors.append((0.5, "Major solunar period"))

    raw = BASE + sum(p for p, _ in factors)

    # Seasonal ceiling: cold water (winter, or under 50°F) tops out at Opportunistic, and a
    # cold front in cold water drops it to Selective at most.
    cold = c.phase == "winter" or (c.water_temp_f is not None and c.water_temp_f < 50)
    cap = 10.0
    if cold:
        cap = 6.0          # Kevin (Dec 28 2026): cold water tops out at Opportunistic, even on a warming day
        if c.front == "post_front" or "cooling rapidly" in temp_trend:
            cap = 4.0
        if raw > cap:
            factors.append((0.0, "Cold water limits activity" if cap >= 6 else "Cold front in cold water"))
    score = int(max(1, min(cap, round(raw))))
    label = label_for(score)

    ranked = sorted((f for f in factors if f[0] != 0 or "Cold" in f[1]), key=lambda f: -abs(f[0]) if f[0] else -9)
    short = [name for _, name in ranked[:2]] or ["Stable, average conditions"]
    return {
        "version": VERSION,
        "score": score,
        "label": label,
        "summary": f"{label} · " + ", ".join(s[0].lower() + s[1:] for s in short),
        "meaning": MEANING[label],
        "factors": [{"factor": name, "effect": "up" if p > 0 else "down" if p < 0 else "cap"} for p, name in ranked],
        "basis": "Estimated from today's weather and season. Not measured fish activity.",
    }


def activity_for(weather: Dict[str, Any], lat: float, lng: float, access: str = "boat", today=None) -> Dict[str, Any]:
    from datetime import date
    from app.engine.quick_picks import PHASE_ALIASES
    from app.utils.season_selector import get_season
    raw = get_season(today or date.today(), lat, lng, weather=weather)
    phase = PHASE_ALIASES.get(str(raw).lower(), str(raw).lower())
    return activity(weather, derive(weather, phase, access))


def _trend(prev: Optional[float], now: Optional[float], step: float, fast: float, up: str, down: str) -> str:
    if prev is None or now is None:
        return "Stable"
    d = now - prev
    if d <= -fast:
        return f"{down} fast" if down == "Falling" else "Cooling rapidly"
    if d <= -step:
        return down
    if d >= fast:
        return f"{up} fast" if up == "Rising" else "Warming rapidly"
    if d >= step:
        return up
    return "Stable"


def daily_outlook(daily: List[Dict[str, Any]], lat: float, lng: float, tz_offset_s: int = 0,
                  access: str = "boat") -> List[Dict[str, Any]]:
    """An activity ESTIMATE for each forecast day, from that day's forecast and its change
    from the day before (pressure and high temperature). Water temperature is never
    forecast: future days use the season alone for the cold-water cap. Day 0 (today)
    is left to the live outlook, so it isn't scored twice from different data."""
    from datetime import datetime, timedelta, timezone
    from app.engine.quick_picks import PHASE_ALIASES
    from app.utils.season_selector import get_season

    tz = timezone(timedelta(seconds=int(tz_offset_s or 0)))
    out = []
    for i, d in enumerate(daily):
        if not d.get("t"):
            continue
        day = datetime.fromtimestamp(int(d["t"]), tz).date()
        entry = {"date": day.isoformat(), "low": d.get("low"), "high": d.get("high"), "pop": d.get("pop"),
                 "description": d.get("description"), "icon": d.get("icon"), "wind": d.get("wind"),
                 "sunrise": d.get("sunrise"), "sunset": d.get("sunset"), "moon_phase": d.get("moon_phase"),
                 "rain_mm": d.get("rain_mm")}
        if i > 0:
            prev = daily[i - 1]
            w = {
                "pressure_mb": d.get("pressure_mb"),
                "pressure_trend": _trend(_num(prev.get("pressure_mb")), _num(d.get("pressure_mb")), 3, 6, "Rising", "Falling"),
                "temp_trend": _trend(_num(prev.get("high")), _num(d.get("high")), 3, 8, "Warming", "Cooling"),
                "wind_mph": d.get("wind"), "cloud_pct": d.get("clouds"),
                "sky_condition": d.get("description") or "",
            }
            raw = get_season(day, lat, lng, weather=None)
            phase = PHASE_ALIASES.get(str(raw).lower(), str(raw).lower())
            a = activity(w, derive(w, phase, access))
            entry["activity"] = {"label": a["label"], "score": a["score"], "summary": a["summary"],
                                 "basis": "Estimated from the forecast and season. Not measured fish activity."}
        out.append(entry)
    return out
