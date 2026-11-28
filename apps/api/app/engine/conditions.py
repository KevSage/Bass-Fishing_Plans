"""Turn a weather snapshot into the discrete conditions the knowledge base scores on."""

from __future__ import annotations

from dataclasses import dataclass, asdict
from typing import Any, Dict, Optional


@dataclass(frozen=True)
class Conditions:
    phase: str                 # winter | prespawn | spawn | postspawn | summer | fall
    water_temp_f: Optional[float]
    water_temp_measured: bool
    clarity: str               # clear | stained | muddy
    light: str                 # low_light | bright_sun | mixed
    wind: str                  # calm | breezy | windy
    wind_mph: float
    front: str                 # post_front | pre_front | stable
    access: str                # boat | bank

    def as_dict(self) -> Dict[str, Any]:
        return asdict(self)


_PHASE_ALIASES = {"pre-spawn": "prespawn", "pre_spawn": "prespawn", "post-spawn": "postspawn",
                  "post_spawn": "postspawn", "late-summer": "summer", "late-fall": "fall"}


def _num(v: Any, default: float = 0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def derive(weather: Dict[str, Any], phase: str, access: str = "boat") -> Conditions:
    phase = _PHASE_ALIASES.get((phase or "").lower(), (phase or "").lower())

    wt = weather.get("water_temp_f", weather.get("estimated_water_temp_f"))
    water_temp = _num(wt, None) if wt is not None else None
    measured = (weather.get("water_temp_source") or {}).get("type") == "usgs"

    wind = _num(weather.get("wind_mph", weather.get("wind_speed")))
    past_wind = _num(weather.get("past_wind_mph"), wind)
    precip = _num(weather.get("precipitation_1h"))
    recent_rain = bool(weather.get("has_recent_rain"))
    sky = str(weather.get("sky_condition") or weather.get("cloud_cover") or "").lower()
    cloud = _num(weather.get("cloud_pct"), 50)

    # Clarity inference (same signals the policy prompt described, now enforced in code)
    if precip >= 0.1 or recent_rain or any(k in sky for k in ("rain", "storm", "drizzle")):
        clarity = "muddy" if (precip >= 0.25 or "storm" in sky or "heavy" in sky) else "stained"
    elif wind >= 15 or past_wind >= 15:
        clarity = "stained"
    elif wind < 8:
        clarity = "clear"
    else:
        clarity = "stained"

    if cloud >= 70 or any(k in sky for k in ("overcast", "rain", "storm", "drizzle", "fog", "mist")):
        light = "low_light"
    elif cloud <= 30 or sky in ("clear", "clear sky"):
        light = "bright_sun"
    else:
        light = "mixed"

    wind_bucket = "calm" if wind < 6 else ("breezy" if wind < 15 else "windy")

    trend = str(weather.get("pressure_trend") or "").lower()
    temp_trend = str(weather.get("temp_trend") or "").lower()
    if "post-front" in trend or ("rising" in trend and "fast" in trend) or "cooling rapidly" in temp_trend:
        front = "post_front"
    elif "falling" in trend:
        front = "pre_front"
    else:
        front = "stable"

    return Conditions(phase=phase, water_temp_f=water_temp, water_temp_measured=measured,
                      clarity=clarity, light=light, wind=wind_bucket, wind_mph=wind,
                      front=front, access=(access or "boat").lower())
