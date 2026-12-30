"""Quick Picks: three lures to throw today, chosen by rules, not by the LLM.

Replaces the app's client-side picker (WeatherOverlay selectLuresForConditions),
which compared AIR temperature with the lures' WATER-temperature ranges, used
calendar months for the season (December = "Fall") and always filled three
slots even when nothing fit.

Here, from the same knowledge base as Decision Engine 2.0 (engine/score.py):
  - phase from season_selector (date + latitude + weather overrides)
  - water temperature measured by a USGS gauge when available, else estimated
  - lures outside their workable water temperature, the season, or today's
    clarity are excluded; the rest are scored with reasons
  - three picks from three different presentation families, leading with the
    best score, second preferring the opposite speed; no randomness, so the
    same conditions always give the same picks
  - fewer than three when fewer fit (never padded)

No plan credit, no OpenAI call. The picks are generic knowledge for today's
conditions, not evidence about the specific lake, and the response says so.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional

from app.engine import kb
from app.engine.conditions import Conditions, derive
from app.engine.score import FAST, _modifier, color_shortlist, score_lure, terminal_for

PHASE_ALIASES = {"pre_spawn": "prespawn", "pre-spawn": "prespawn", "pre spawn": "prespawn",
                 "post_spawn": "postspawn", "post-spawn": "postspawn", "post spawn": "postspawn"}

FAMILY_LABELS = {
    "horizontal_reaction": "moving bait",
    "vertical_reaction": "reaction bait",
    "bottom_dragging": "bottom bait",
    "bottom_hopping": "bottom bait",
    "hovering_finesse": "finesse",
    "topwater_horizontal": "topwater",
    "topwater_precision": "topwater",
}


def lure_id(name: str) -> str:
    """Lure Library id for a KB lure name ("flat-sided crankbait" -> "flat_sided_crankbait")."""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def _why(reasons: List[str]) -> str:
    text = "; ".join(reasons[:3])
    return (text[:1].upper() + text[1:]) if text else "Fits today's conditions"


PROPER = {"texas rig": "Texas rig", "carolina rig": "Carolina rig", "ned rig": "Ned rig",
          "neko rig": "Neko rig", "whopper plopper": "Plopping bait"}   # generic name, not the trademark
COLD_RETRIEVE_BELOW_F = 55.0


def _a(name: str) -> str:
    shown = PROPER.get(name, name)
    return ("an " if shown[:1].lower() in "aeiou" else "a ") + shown


def retrieve_cue(lure: str, c: Conditions) -> Optional[str]:
    """One-line retrieve for today's water: the cold cue under 55°F (or in winter when the
    temperature is unknown), else the warm one. From knowledge/lures/*.yaml."""
    cue = kb.lures()[lure].get("retrieve_cue") or {}
    cold = c.water_temp_f < COLD_RETRIEVE_BELOW_F if c.water_temp_f is not None else c.phase == "winter"
    return cue.get("cold" if cold else "warm")


def _temp_word(t: float) -> str:
    return "Cold" if t < 50 else "Cool" if t < 60 else "Warm" if t < 75 else "Hot"


def summary(s: Dict[str, Any], c: Conditions, variant: int = 0) -> str:
    """One plain sentence on why this lure fits today, from conditions only (the Lake Home has
    no structure or target data, so it never mentions grass, docks or other targets)."""
    e = kb.lures()[s["lure"]]
    a = _a(s["lure"])
    ideal = any("ideal" in r for r in s["reasons"])
    staple = (e.get("seasons") or {}).get(c.phase) == "strong"
    helps = None
    if c.wind != "calm" and _modifier(e, "wind", c.wind) > 0:
        helps = "the wind"
    elif c.light == "low_light" and _modifier(e, "light", c.light) > 0:
        helps = "the low light"
    elif c.light == "bright_sun" and _modifier(e, "light", c.light) > 0:
        helps = "the bright sun"
    elif c.front == "pre_front" and _modifier(e, "fronts", c.front) > 0:
        helps = "the coming front"
    elif _modifier(e, "clarity", c.clarity) > 0:
        helps = f"likely {c.clarity} water"

    temp = _temp_word(c.water_temp_f) if c.water_temp_f is not None else None
    if ideal and temp:
        # Three phrasings so cycling through the picks doesn't read like a form letter.
        lead = [f"{temp} water keeps {a} in its best range",
                f"{a[0].upper() + a[1:]} is right at home in {temp.lower()} water",
                f"{temp} water is {a}'s sweet spot"][variant % 3]
        return f"{lead}, and {helps} helps it today." if helps else f"{lead} today."
    if staple:
        lead = f"{a[0].upper() + a[1:]} is a {c.phase} staple"
        if helps:
            return f"{lead}, and {helps} helps it today."
        return f"{lead}, and it still works in {temp.lower()} water." if temp else f"{lead}."
    if helps:
        return f"{helps[0].upper() + helps[1:]} favors {a} today."
    return f"{a[0].upper() + a[1:]} fits today's conditions."


def pick(c: Conditions, n: int = 3, lake_name: Optional[str] = None) -> Dict[str, Any]:
    scored = [score_lure(name, c) for name in sorted(kb.lures())]
    viable = sorted((s for s in scored if "score" in s), key=lambda s: (-s["score"], s["lure"]))
    excluded = {s["lure"]: s["excluded"] for s in scored if "excluded" in s}

    chosen: List[Dict[str, Any]] = []
    families: set = set()
    if viable:
        chosen.append(viable[0])
        families.add(viable[0]["family"])
    # Second: another family, the opposite speed when one is close to the best.
    if viable and n >= 2:
        lead_fast = viable[0]["family"] in FAST
        others = [s for s in viable if s["family"] not in families]
        opposite = [s for s in others if (s["family"] in FAST) != lead_fast]
        second = opposite[0] if opposite and opposite[0]["score"] >= viable[0]["score"] - 4 else (others[0] if others else None)
        if second:
            chosen.append(second)
            families.add(second["family"])
    # Remaining: best of families not used yet.
    for s in viable:
        if len(chosen) >= n:
            break
        if s["family"] not in families:
            chosen.append(s)
            families.add(s["family"])

    picks = []
    for i, s in enumerate(chosen):
        term = terminal_for(s["lure"], c)
        picks.append({
            "lure": s["lure"],
            "lure_id": lure_id(s["lure"]),
            "family": s["family"],
            "kind": FAMILY_LABELS.get(s["family"], "lure"),
            "why": _why(s["reasons"]),
            "summary": summary(s, c, i),
            "retrieve": retrieve_cue(s["lure"], c),
            "reasons": s["reasons"],
            "colors": color_shortlist(s["lure"], c, term.get("soft_plastic"), n=2, lake_name=lake_name),
            **term,
            "depth_ft": s.get("depth_ft"),
            "score": s["score"],
        })
    return {"picks": picks, "excluded": excluded}


def describe_conditions(weather: Dict[str, Any], c: Conditions) -> Dict[str, Any]:
    """What the picks were based on, each with where it came from."""
    src = weather.get("water_temp_source") or {}
    measured = src.get("type") == "usgs"
    return {
        "phase": c.phase,
        "water_temp_f": c.water_temp_f,
        "water_temp_basis": ("measured" if measured else "estimated") if c.water_temp_f is not None else None,
        "water_temp_site": src.get("site_name") or src.get("site_id") if measured else None,
        "clarity": c.clarity,
        "clarity_basis": "inferred from recent rain and wind",
        "light": c.light,
        "wind": c.wind,
        "wind_mph": c.wind_mph,
        "front": c.front,
        "air_temp_f": weather.get("temp_f"),
        "sky": weather.get("sky_condition"),
    }


def quick_picks(weather: Dict[str, Any], lat: float, lng: float, access: str = "boat",
                lake_name: Optional[str] = None, today: Optional[date] = None) -> Dict[str, Any]:
    from app.utils.season_selector import get_season

    raw = get_season(today or date.today(), lat, lng, weather=weather)
    phase = PHASE_ALIASES.get(str(raw).lower(), str(raw).lower())
    c = derive(weather, phase, access)
    result = pick(c, lake_name=lake_name)
    return {
        "picks": result["picks"],
        "conditions": describe_conditions(weather, c),
        "basis": "Season, water temperature and today's weather. General bass knowledge, not specific to this lake.",
        "excluded_count": len(result["excluded"]),
    }
