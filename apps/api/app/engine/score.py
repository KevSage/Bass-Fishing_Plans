"""Score every lure and target against today's conditions using the knowledge base,
then pick primary/secondary lures, their targets, and a color shortlist.

Hard rules (exclusions) come from the KB:
  - lure season = avoid, water temp outside the workable window, clarity score -2
  - target season = avoid, unmet `requires` (wind, current), not reachable from the bank
Everything else is a weighted score; variety comes from choosing among near-ties.
"""

from __future__ import annotations

import hashlib
import math
import random
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from app.engine import kb
from app.engine.conditions import Conditions

SEASON_POINTS = {"strong": 3.0, "conditional": 0.5}
CONFIDENCE_WEIGHT = {"consensus": 1.0, "pro": 0.85, "contested": 0.6}
MODIFIER_WEIGHTS = {"clarity": 1.5, "light": 1.0, "wind": 1.0, "fronts": 1.5}
RECENT_PENALTY = 1.5          # per recent appearance (soft, replaces hard bans)
NEAR_TIE = 1.0                # candidates within this many points of the best can be picked
FAST = {"horizontal_reaction", "vertical_reaction", "topwater_horizontal", "topwater_precision"}


# ---------------------------------------------------------------- helpers
def _ranges(v: Any) -> List[Tuple[float, float]]:
    """ideal can be [lo, hi] or [[lo, hi], [lo, hi]]."""
    if not v:
        return []
    if isinstance(v[0], (list, tuple)):
        return [(float(a), float(b)) for a, b in v]
    return [(float(v[0]), float(v[1]))]


def _in(t: float, rs: List[Tuple[float, float]]) -> bool:
    return any(lo <= t <= hi for lo, hi in rs)


def _fmt(rs: List[Tuple[float, float]]) -> str:
    return " or ".join(f"{lo:g}–{hi:g}°F" for lo, hi in rs)


def _modifier(entry: Dict[str, Any], key: str, cond_value: str) -> float:
    table = entry.get(key)
    if not isinstance(table, dict):
        return 0.0
    if key == "fronts":
        return float(table.get(cond_value, 0)) if cond_value != "stable" else 0.0
    if key == "light" and cond_value == "mixed":
        return 0.0
    return float(table.get(cond_value, 0))


# ---------------------------------------------------------------- lures
def score_lure(name: str, c: Conditions, recent: Optional[List[str]] = None) -> Dict[str, Any]:
    e = kb.lures()[name]
    reasons: List[str] = []
    season = (e.get("seasons") or {}).get(c.phase, "conditional")
    if season == "avoid":
        return {"lure": name, "excluded": f"not a {c.phase} lure"}

    score = SEASON_POINTS.get(season, 0.0)
    if season == "strong":
        reasons.append(f"a {c.phase} staple")

    wt = e.get("water_temp_f") or {}
    if c.water_temp_f is not None:
        t = c.water_temp_f
        ideal, workable = _ranges(wt.get("ideal")), _ranges(wt.get("workable"))
        if wt.get("avoid_below") is not None and t < float(wt["avoid_below"]):
            return {"lure": name, "excluded": f"water {t:.0f}°F is below its {wt['avoid_below']}°F floor"}
        if wt.get("avoid_above") is not None and t > float(wt["avoid_above"]):
            return {"lure": name, "excluded": f"water {t:.0f}°F is above its {wt['avoid_above']}°F limit"}
        if workable and not _in(t, workable):
            return {"lure": name, "excluded": f"water {t:.0f}°F is outside its {_fmt(workable)} range"}
        if ideal and _in(t, ideal):
            # Precise fits beat generalists: narrower ideal windows that include today score higher
            width = min(hi - lo for lo, hi in ideal if lo <= t <= hi)
            score += 2.0 + 1.5 * max(0.0, min(1.0, (40.0 - width) / 30.0))
            reasons.append(f"{t:.0f}°F water is in its ideal {_fmt(ideal)} window")
        elif workable:
            score += 1.0

    conf = CONFIDENCE_WEIGHT.get(e.get("confidence", "pro"), 0.85)
    clarity_score = _modifier(e, "clarity", c.clarity)
    if clarity_score <= -2:
        return {"lure": name, "excluded": f"poor fit for {c.clarity} water"}
    labels = {
        "clarity": lambda v: f"suits {v} water",
        "light": lambda v: "low light favors it" if v == "low_light" else "bright sun favors it",
        "wind": lambda v: f"{v} conditions favor it",
        "fronts": lambda v: f"{v.replace('_', '-')} conditions favor it",
    }
    for key, val in (("clarity", c.clarity), ("light", c.light), ("wind", c.wind), ("fronts", c.front)):
        m = _modifier(e, key, val)
        if m:
            score += m * MODIFIER_WEIGHTS[key] * conf
            if m > 0:
                reasons.append(labels[key](val))

    if c.access == "bank":
        depth = e.get("depth_ft") or [0, 0]
        if depth and float(depth[0]) >= 12:
            score -= 2.0  # hard to reach offshore depths from the bank

    n_recent = sum(1 for r in (recent or []) if r == name)
    if n_recent:
        score -= RECENT_PENALTY * n_recent

    return {"lure": name, "score": round(score, 2), "season": season, "family": e.get("family"),
            "reasons": reasons, "targets": e.get("targets") or [], "depth_ft": e.get("depth_ft")}


# ---------------------------------------------------------------- targets
def score_target(name: str, c: Conditions, allowed: Optional[set] = None) -> Dict[str, Any]:
    e = kb.targets()[name]
    if allowed is not None and name not in allowed:
        return {"target": name, "excluded": "not reachable from the bank"}
    season = (e.get("seasons") or {}).get(c.phase, "conditional")
    if season == "avoid":
        return {"target": name, "excluded": f"not a {c.phase} target"}
    req = e.get("requires") or {}
    if req.get("wind_mph_min") is not None and c.wind_mph < float(req["wind_mph_min"]):
        return {"target": name, "excluded": f"needs {req['wind_mph_min']}+ mph wind (now {c.wind_mph:.0f})"}
    if req.get("current"):
        return {"target": name, "excluded": "needs current (unknown for this water)"}

    score = SEASON_POINTS.get(season, 0.0) + (1.0 if season == "strong" else 0.0)
    conf = CONFIDENCE_WEIGHT.get(e.get("confidence", "pro"), 0.85)
    for key, val in (("light", c.light), ("wind", c.wind), ("fronts", c.front)):
        score += _modifier(e, key, val) * MODIFIER_WEIGHTS[key] * conf
    return {"target": name, "score": round(score, 2), "season": season}


# ---------------------------------------------------------------- colors
def forage_colors(lake_name: Optional[str]) -> List[str]:
    """Colors matching a lake's known dominant forage (knowledge/colors/forage.yaml)."""
    if not lake_name:
        return []
    name = lake_name.strip().lower()
    for entry in (kb.colors().get("forage", {}).get("forage") or {}).values():
        if any(name == w.lower() or w.lower() in name for w in (entry.get("waters") or [])):
            return list(entry.get("prefer") or [])
    return []


def color_shortlist(lure: str, c: Conditions, soft_plastic: Optional[str] = None, n: int = 4,
                    lake_name: Optional[str] = None) -> List[str]:
    from app.canon.pools import COLOR_DETECTABILITY_TAGS, get_color_pool_for_lure

    from app.canon.pools import HARDBAIT_LURES, HARDBAIT_ONLY_COLORS

    pool = list(get_color_pool_for_lure(lure, soft_plastic))
    # Respect validate.py's color rules so plans don't fail validation
    if lure in ("jerkbait", "soft jerkbait"):
        pool = [col for col in pool if col != "black/blue"]
    if lure not in HARDBAIT_LURES:
        pool = [col for col in pool if col not in HARDBAIT_ONLY_COLORS]
    want = {"clear": "REALISM", "stained": "SIGNAL", "muddy": "SILHOUETTE"}[c.clarity]
    seasonal = kb.colors().get("seasonal_color", {})
    early = set((seasonal.get("early_spring") or {}).get("prefer") or [])
    shad_at = float(seasonal.get("switch_to_shad_at_water_f") or 58)
    forage = set(forage_colors(lake_name))

    def rank(color: str) -> float:
        tag = COLOR_DETECTABILITY_TAGS.get(color, "")
        r = 2.0 if tag == want else (1.0 if (want == "SILHOUETTE" and tag == "SIGNAL") else 0.0)
        if c.light == "low_light" and tag == "SILHOUETTE":
            r += 0.5
        if c.phase in ("winter", "prespawn") and color in early and (c.water_temp_f or 99) < shad_at:
            r += 0.75
        if (c.water_temp_f or 0) >= shad_at and "shad" in color:
            r += 0.5
        if color in forage:
            r += 1.0  # match the lake's known forage within the clarity family
        return r

    return sorted(pool, key=lambda col: (-rank(col), pool.index(col)))[:n]


# ---------------------------------------------------------------- soft plastics / trailers
def terminal_for(lure: str, c: Conditions) -> Dict[str, str]:
    """Pick the soft plastic (rigs) or trailer (jigs/bladed) from the allowed lists in pools.py.
    Returns {"soft_plastic": ...} or {"trailer": ...} or {}."""
    from app.canon import pools

    t = c.water_temp_f if c.water_temp_f is not None else 65.0
    plastics = pools.TERMINAL_PLASTIC_MAP.get(lure)
    if plastics:
        by_lure = {"ned rig": "ned worm", "wacky rig": "stickbait", "shaky head": "finesse worm",
                   "neko rig": "finesse worm", "dropshot": "finesse worm"}
        if lure in by_lure:
            pick = by_lure[lure]
            if lure == "dropshot" and "small minnow" in plastics and c.phase in ("winter", "fall") and c.clarity == "clear":
                pick = "small minnow"  # baitfish profile for cold, clear suspended fish
        else:  # texas / carolina rig: season drives the profile
            pick = {"winter": "craw", "prespawn": "craw", "spawn": "lizard", "postspawn": "ribbon tail worm",
                    "summer": "ribbon tail worm", "fall": "craw"}.get(c.phase, "finesse worm")
            if c.clarity == "clear" and c.front == "post_front":
                pick = "finesse worm"
        return {"soft_plastic": pick if pick in plastics else sorted(plastics)[0]}

    bucket = pools.TRAILER_BUCKET_BY_LURE.get(lure)
    req = pools.TRAILER_REQUIREMENT.get(lure)
    if bucket and req == "required":
        options = list(getattr(pools, bucket))
        if bucket == "JIG_TRAILERS":
            pick = "chunk" if t < 50 else "craw"  # chunk = slower fall in cold water
        elif bucket == "UNDERSPIN_TRAILERS":
            pick = "paddle tail swimbait"
        else:  # chatterbait / swim jig: craw early in the year, swimbait-style once shad are the forage
            pick = "craw" if (c.phase in ("winter", "prespawn") and t < 58) else "paddle tail swimbait"
        return {"trailer": pick if pick in options else options[0]}
    return {}


# ---------------------------------------------------------------- selection
def _rng(c: Conditions, lat: float, lon: float, salt: str = "") -> random.Random:
    """Stable within a day/location/access (regenerating gives the same plan unless
    recent-lure penalties change), different across days."""
    key = f"{date.today().isoformat()}|{round(lat, 2)}|{round(lon, 2)}|{c.access}|{salt}"
    return random.Random(int(hashlib.sha256(key.encode()).hexdigest()[:12], 16))


def _pick(cands: List[Dict[str, Any]], rng: random.Random) -> Dict[str, Any]:
    best = cands[0]["score"]
    pool = [x for x in cands if x["score"] >= best - NEAR_TIE]
    weights = [math.exp(x["score"] - best) for x in pool]
    return rng.choices(pool, weights=weights, k=1)[0]


def _targets_for(lure: Dict[str, Any], ranked_targets: List[Dict[str, Any]], k: int = 3) -> List[str]:
    by_name = {t["target"]: t for t in ranked_targets}
    preferred = [t for t in lure["targets"] if t in by_name]
    preferred.sort(key=lambda t: -by_name[t]["score"])
    picks = preferred[:k]
    for t in ranked_targets:  # fill from best remaining viable targets
        if len(picks) >= k:
            break
        if t["target"] not in picks:
            picks.append(t["target"])
    return picks


def select(c: Conditions, lat: float, lon: float, recent_primary: Optional[List[str]] = None,
           recent_secondary: Optional[List[str]] = None, allowed_targets: Optional[List[str]] = None,
           lake_name: Optional[str] = None) -> Dict[str, Any]:
    recent = (recent_primary or []) + (recent_secondary or [])
    scored = [score_lure(n, c, recent) for n in kb.lures()]
    viable = sorted([s for s in scored if "score" in s], key=lambda s: -s["score"])
    excluded = {s["lure"]: s["excluded"] for s in scored if "excluded" in s}
    if len(viable) < 2:
        raise RuntimeError(f"engine: only {len(viable)} viable lures for {c}")

    rng = _rng(c, lat, lon)
    primary = _pick(viable, rng)

    # Secondary: a different presentation family, preferably the opposite speed (fast vs slow)
    p_fast = primary["family"] in FAST
    others = [s for s in viable if s["lure"] != primary["lure"] and s["family"] != primary["family"]]
    opposite = [s for s in others if (s["family"] in FAST) != p_fast]
    pool = opposite if opposite and opposite[0]["score"] >= viable[0]["score"] - 4 else others
    secondary = _pick(pool or [s for s in viable if s["lure"] != primary["lure"]], rng)
    if secondary["score"] > primary["score"]:
        primary, secondary = secondary, primary  # lead with the stronger pattern

    allowed = set(allowed_targets) if allowed_targets else None
    t_scored = [score_target(n, c, allowed) for n in kb.targets()]
    t_viable = sorted([t for t in t_scored if "score" in t], key=lambda t: -t["score"])

    return {
        "conditions": c.as_dict(),
        "primary": {**primary, **terminal_for(primary["lure"], c), "targets": _targets_for(primary, t_viable),
                    "colors": color_shortlist(primary["lure"], c, terminal_for(primary["lure"], c).get("soft_plastic"), lake_name=lake_name)},
        "secondary": {**secondary, **terminal_for(secondary["lure"], c), "targets": _targets_for(secondary, t_viable),
                      "colors": color_shortlist(secondary["lure"], c, terminal_for(secondary["lure"], c).get("soft_plastic"), lake_name=lake_name)},
        "top_lures": [(s["lure"], s["score"]) for s in viable[:8]],
        "excluded_lures": excluded,
        "excluded_targets": {t["target"]: t["excluded"] for t in t_scored if "excluded" in t},
    }
