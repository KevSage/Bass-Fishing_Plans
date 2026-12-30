# apps/api/app/services/window_light.py
"""
Light during a fishing window, and the window's checkpoint labels (Dec 30 2026).

A 12:15–4:15 AM trip was written as a daytime plan ("Morning… Midday… as they warm with the
rising sun"): the writer was never told the trip's hours (ENGINE_TARGETS off) and, even with
the window, nothing about darkness. This module works out, from the lake's own sunrise and
sunset, whether the trip is dark, daylight, or crosses sunrise/sunset, and gives the writer a
plain statement of it. Facts only: it says what the light is, never which lure to use.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional


def parse_clock(s: Optional[str]) -> Optional[int]:
    """'7:38 AM' -> minutes since midnight; None if it doesn't parse."""
    m = re.match(r"^\s*(\d{1,2}):(\d{2})\s*([AP]M)\s*$", s or "", re.I)
    if not m:
        return None
    h = int(m.group(1)) % 12 + (12 if m.group(3).upper() == "PM" else 0)
    return h * 60 + int(m.group(2))


def fmt(t: datetime) -> str:
    return t.strftime("%-I:%M %p")


def light_for_window(start: datetime, end: datetime, sunrise: Optional[str], sunset: Optional[str]) -> Optional[Dict[str, Any]]:
    """Daylight inside [start, end] (lake-local times with offset), from that day's sunrise and
    sunset strings. Overnight windows use the same times on the next day (a minute or two off)."""
    sr, ss = parse_clock(sunrise), parse_clock(sunset)
    if sr is None or ss is None or ss <= sr or end <= start:
        return None
    total = (end - start).total_seconds() / 60
    lit = 0.0
    sunrises: List[datetime] = []
    sunsets: List[datetime] = []
    day = start.replace(hour=0, minute=0, second=0, microsecond=0)
    while day < end:
        rise, set_ = day + timedelta(minutes=sr), day + timedelta(minutes=ss)
        a, b = max(start, rise), min(end, set_)
        if b > a:
            lit += (b - a).total_seconds() / 60
        if start < rise < end:
            sunrises.append(rise)
        if start < set_ < end:
            sunsets.append(set_)
        day += timedelta(days=1)

    span = f"{fmt(start)}–{fmt(end)}"
    if lit <= 0:
        phase = "dark"
        note = (f"LIGHT: the whole trip ({span}) is in darkness: sunset {sunset}, sunrise {sunrise}. Write it as a night trip. "
                "Never mention the sun, sunrise warming, shade, bright light or 'midday'; describe fishing in the dark "
                "(low light, fish feeding by sound, vibration and silhouette).")
    elif lit >= total - 1:
        phase = "daylight"
        note = f"LIGHT: the whole trip ({span}) is in daylight: sunrise {sunrise}, sunset {sunset}."
    else:
        events = [f"sunrise at {fmt(t)} (dark before it, light after)" for t in sunrises] + \
                 [f"sunset at {fmt(t)} (light before it, dark after)" for t in sunsets]
        phase = "dawn" if sunrises and not sunsets else "dusk" if sunsets and not sunrises else "mixed"
        note = (f"LIGHT: the trip ({span}) crosses " + "; ".join(events) + ". "
                "Match each checkpoint's advice to the light at that time; don't describe sun or shade while it's dark.")
    return {"phase": phase, "lit_minutes": round(lit), "minutes": round(total), "sunrise": sunrise, "sunset": sunset, "note": note}


def window_checkpoints(start: datetime, end: datetime) -> List[str]:
    """Three line labels for a window without an engine timeline: the start, the middle and the
    last stretch (three quarters in), on the quarter hour, inside the window."""
    def q(t: datetime) -> datetime:
        m = (t.minute // 15) * 15
        return t.replace(minute=m, second=0, microsecond=0)
    total = end - start
    mid = q(start + total / 2)
    late = q(start + total * 3 / 4)
    if late <= mid:
        late = mid
    return [fmt(start), fmt(mid if mid > start else start), fmt(late if late > start else start)]


def window_prompt_note(weather: Dict[str, Any], engine_has_timeline: bool) -> str:
    """Prompt lines about the window that every plan with a window gets: the light, and (when the
    target-first engine didn't already set them) the window and its timed lines."""
    fw = weather.get("forecast_window") or {}
    if not (fw.get("start") and fw.get("end")):
        return ""
    try:
        start, end = datetime.fromisoformat(fw["start"]), datetime.fromisoformat(fw["end"])
    except ValueError:
        return ""
    lines: List[str] = []
    if not engine_has_timeline:
        a, b, c = window_checkpoints(start, end)
        minutes = round((end - start).total_seconds() / 60)
        lines += [
            f"FISHING WINDOW: {fmt(start)}–{fmt(end)} ({minutes} min). All advice is for this window only; "
            f"nothing before {fmt(start)} or after {fmt(end)}.",
            f"day_progression: exactly 3 lines starting with '{a}:', '{b}:' and '{c}:' (these REPLACE "
            "Morning/Midday/Evening for this trip); each line is what to do from that time, inside the window.",
        ]
    light = weather.get("window_light")
    if light and light.get("note"):
        lines.append(light["note"])
    return ("\n" + "\n".join(lines) + "\n") if lines else ""
