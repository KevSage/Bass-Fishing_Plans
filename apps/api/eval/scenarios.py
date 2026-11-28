"""
Fixed scenarios for the strategy-engine harness.

Each scenario overrides a real weather snapshot (fixtures/weather_template.json)
with controlled conditions, so runs are repeatable and comparable across engine
versions. Values are plausible, not historical records.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any, Dict, List

TEMPLATE = json.loads((Path(__file__).parent / "fixtures" / "weather_template.json").read_text())

# Locations (lat, lon, name)
BULL_SLUICE = (33.9848, -84.3752, "Bull Sluice Lake")
LANIER = (34.2100, -83.9300, "Lake Lanier")
OKEECHOBEE = (26.9128, -80.8446, "Lake Okeechobee")
MILLE_LACS = (46.2400, -93.6500, "Mille Lacs Lake")


def _narrative(w: Dict[str, Any]) -> str:
    """Mirror the structure of weather.py's forecast_narrative."""
    return (
        f"TEMP CONTEXT: {w['temp_trend']} ({int(w['past_temp_f'])}°F -> {int(w['temp_f'])}°F over 4hrs). "
        f"Season: {w['temp_season_context']}. "
        f"{'MEASURED' if w['water_temp_source']['type'] == 'usgs' else 'ESTIMATED'} WATER TEMP: {w['water_temp_f']}°F. "
        f"WIND CONTEXT: Representative wind is {int(w['wind_mph'])}mph (Gusts {int(w['wind_gust_mph'])}mph). "
        f"Was {int(w['past_wind_mph'])}mph 4hrs ago. "
        f"PRESSURE TREND: {w['pressure_trend']} ({w['past_pressure_mb']}mb -> {w['pressure_mb']}mb). "
        f"SKY: {w['cloud_cover']}."
    )


def build_weather(**overrides: Any) -> Dict[str, Any]:
    w = copy.deepcopy(TEMPLATE)
    w.pop("hourly_forecast", None)
    w.update(overrides)
    w.setdefault("past_temp_f", w["temp_f"])
    w["estimated_water_temp_f"] = overrides.get("estimated_water_temp_f", w["water_temp_f"])
    w["water_temp_source"] = {"type": "estimate", "basis": "harness fixture"}
    w["wind_speed"] = w["wind_mph"]
    w["forecast_wind_max"] = max(w["wind_mph"], w.get("future_wind_mph", w["wind_mph"]))
    w["forecast_narrative"] = _narrative(w)
    return w


def S(sid: str, phase: str, loc, label: str, access: str = "boat", **weather: Any) -> Dict[str, Any]:
    lat, lon, name = loc
    return {"id": sid, "phase": phase, "lat": lat, "lon": lon, "location": name,
            "access": access, "label": label, "weather": build_weather(**weather)}


CALM_SUN = dict(cloud_cover="clear sky", sky_condition="Clear", cloud_pct=0, uv_index=5)
OVERCAST = dict(cloud_cover="overcast clouds", sky_condition="Overcast", cloud_pct=95, uv_index=1)
RAIN = dict(cloud_cover="moderate rain", sky_condition="Rain", cloud_pct=100, uv_index=0,
            precipitation_1h=0.3, has_recent_rain=True)
STABLE = dict(pressure_trend="Stable", past_pressure_mb=1016, pressure_mb=1016)
FALLING = dict(pressure_trend="Falling Fast (Front Approaching)", past_pressure_mb=1016, pressure_mb=1009)
POSTFRONT = dict(pressure_trend="Rising Fast (Post-Front)", past_pressure_mb=1018, pressure_mb=1029)

SCENARIOS: List[Dict[str, Any]] = [
    # --- Winter ---
    S("W1", "winter", BULL_SLUICE, "Cold, stable, bluebird", water_temp_f=45, temp_f=48, past_temp_f=40, temp_high=52, temp_low=33,
      temp_trend="Warming", temp_season_context="winter", wind_mph=4, wind_gust_mph=8, past_wind_mph=4, **CALM_SUN, **STABLE),
    S("W2", "winter", BULL_SLUICE, "Post-cold-front, high pressure", water_temp_f=43, temp_f=38, past_temp_f=44, temp_high=41, temp_low=26,
      temp_trend="Cooling Rapidly", temp_season_context="winter", wind_mph=12, wind_gust_mph=22, past_wind_mph=16, **CALM_SUN, **POSTFRONT),
    S("W3", "winter", BULL_SLUICE, "Warm spell, windy, cloudy", water_temp_f=52, temp_f=66, past_temp_f=58, temp_high=68, temp_low=50,
      temp_trend="Warming Rapidly", temp_season_context="winter", wind_mph=14, wind_gust_mph=24, past_wind_mph=10, **OVERCAST, **FALLING),
    S("W4", "winter", LANIER, "Cold rain, muddy runoff", water_temp_f=47, temp_f=46, past_temp_f=48, temp_high=49, temp_low=40,
      temp_trend="Stable", temp_season_context="winter", wind_mph=8, wind_gust_mph=15, past_wind_mph=7, **RAIN, **STABLE),
    # --- Prespawn ---
    S("P1", "prespawn", BULL_SLUICE, "Warming, windy, cloudy", water_temp_f=54, temp_f=64, past_temp_f=56, temp_high=67, temp_low=45,
      temp_trend="Warming", temp_season_context="pre-spawn", wind_mph=13, wind_gust_mph=21, past_wind_mph=9, **OVERCAST, **FALLING),
    S("P2", "prespawn", LANIER, "Stable, sunny, calm", water_temp_f=57, temp_f=68, past_temp_f=60, temp_high=71, temp_low=48,
      temp_trend="Warming", temp_season_context="pre-spawn", wind_mph=3, wind_gust_mph=6, past_wind_mph=3, **CALM_SUN, **STABLE),
    S("P3", "prespawn", BULL_SLUICE, "Cold-front setback", water_temp_f=51, temp_f=49, past_temp_f=58, temp_high=52, temp_low=36,
      temp_trend="Cooling Rapidly", temp_season_context="pre-spawn", wind_mph=15, wind_gust_mph=26, past_wind_mph=18, **CALM_SUN, **POSTFRONT),
    S("P4", "prespawn", LANIER, "After heavy rain, stained", water_temp_f=58, temp_f=63, past_temp_f=61, temp_high=65, temp_low=52,
      temp_trend="Stable", temp_season_context="pre-spawn", wind_mph=7, wind_gust_mph=12, past_wind_mph=6, **RAIN, **STABLE),
    # --- Spawn ---
    S("S1", "spawn", BULL_SLUICE, "Calm, sunny, stable", water_temp_f=65, temp_f=76, past_temp_f=68, temp_high=79, temp_low=58,
      temp_trend="Warming", temp_season_context="spawn window", wind_mph=3, wind_gust_mph=6, past_wind_mph=3, **CALM_SUN, **STABLE),
    S("S2", "spawn", LANIER, "Windy, overcast", water_temp_f=66, temp_f=72, past_temp_f=70, temp_high=74, temp_low=60,
      temp_trend="Stable", temp_season_context="spawn window", wind_mph=14, wind_gust_mph=22, past_wind_mph=12, **OVERCAST, **FALLING),
    S("S3", "spawn", OKEECHOBEE, "Florida winter spawn, post-front", water_temp_f=63, temp_f=61, past_temp_f=70, temp_high=64, temp_low=50,
      temp_trend="Cooling Rapidly", temp_season_context="spawn window", wind_mph=16, wind_gust_mph=25, past_wind_mph=18, **CALM_SUN, **POSTFRONT),
    # --- Postspawn ---
    S("PS1", "postspawn", BULL_SLUICE, "Early summer calm morning", water_temp_f=71, temp_f=74, past_temp_f=66, temp_high=86, temp_low=64,
      temp_trend="Warming", temp_season_context="post-spawn", wind_mph=2, wind_gust_mph=5, past_wind_mph=2, **CALM_SUN, **STABLE),
    S("PS2", "postspawn", LANIER, "Windy, partly cloudy", water_temp_f=73, temp_f=80, past_temp_f=77, temp_high=84, temp_low=66,
      temp_trend="Stable", temp_season_context="post-spawn", wind_mph=12, wind_gust_mph=19, past_wind_mph=10,
      cloud_cover="broken clouds", sky_condition="Clouds", cloud_pct=60, uv_index=6, **STABLE),
    # --- Summer ---
    S("SU1", "summer", BULL_SLUICE, "Hot, calm, bluebird", water_temp_f=85, temp_f=92, past_temp_f=84, temp_high=95, temp_low=73,
      temp_trend="Warming", temp_season_context="summer", wind_mph=3, wind_gust_mph=6, past_wind_mph=2, **CALM_SUN, **STABLE),
    S("SU2", "summer", LANIER, "Overcast, breezy", water_temp_f=82, temp_f=84, past_temp_f=86, temp_high=87, temp_low=72,
      temp_trend="Stable", temp_season_context="summer", wind_mph=11, wind_gust_mph=18, past_wind_mph=9, **OVERCAST, **FALLING),
    S("SU3", "summer", BULL_SLUICE, "After thunderstorm, muddy", water_temp_f=83, temp_f=80, past_temp_f=90, temp_high=91, temp_low=72,
      temp_trend="Cooling Rapidly", temp_season_context="summer", wind_mph=6, wind_gust_mph=14, past_wind_mph=18, **RAIN, **STABLE),
    S("SU4", "summer", BULL_SLUICE, "Hot, calm, bluebird — BANK", access="bank", water_temp_f=85, temp_f=92, past_temp_f=84,
      temp_high=95, temp_low=73, temp_trend="Warming", temp_season_context="summer", wind_mph=3, wind_gust_mph=6, past_wind_mph=2,
      **CALM_SUN, **STABLE),
    S("SU5", "summer", MILLE_LACS, "Northern summer, breezy", water_temp_f=72, temp_f=78, past_temp_f=72, temp_high=80, temp_low=60,
      temp_trend="Warming", temp_season_context="summer", wind_mph=12, wind_gust_mph=20, past_wind_mph=10,
      cloud_cover="scattered clouds", sky_condition="Clouds", cloud_pct=35, uv_index=6, **STABLE),
    # --- Fall ---
    S("F1", "fall", BULL_SLUICE, "Cooling, windy, cloudy", water_temp_f=68, temp_f=66, past_temp_f=72, temp_high=70, temp_low=52,
      temp_trend="Cooling", temp_season_context="fall", wind_mph=13, wind_gust_mph=22, past_wind_mph=10, **OVERCAST, **FALLING),
    S("F2", "fall", LANIER, "Stable, sunny", water_temp_f=64, temp_f=72, past_temp_f=63, temp_high=74, temp_low=50,
      temp_trend="Warming", temp_season_context="fall", wind_mph=4, wind_gust_mph=8, past_wind_mph=4, **CALM_SUN, **STABLE),
    S("F3", "fall", BULL_SLUICE, "Late fall, post-front", water_temp_f=55, temp_f=50, past_temp_f=60, temp_high=53, temp_low=34,
      temp_trend="Cooling Rapidly", temp_season_context="fall", wind_mph=14, wind_gust_mph=24, past_wind_mph=17, **CALM_SUN, **POSTFRONT),
    S("F4", "fall", BULL_SLUICE, "Cooling, windy, cloudy — BANK", access="bank", water_temp_f=68, temp_f=66, past_temp_f=72,
      temp_high=70, temp_low=52, temp_trend="Cooling", temp_season_context="fall", wind_mph=13, wind_gust_mph=22, past_wind_mph=10,
      **OVERCAST, **FALLING),
]

# Scenarios used for the back-to-back "regenerate" simulation (repetition bans active)
CHAINED_IDS = ["W1", "P1", "SU1"]
