# apps/api/app/engine/strategy.py
"""
Target-first strategy for generated plans (Clarity 2.0, agreed Dec 28 2026).

Order of decisions:
  1. Which target TYPES make sense today: season, conditions, access and the length of
     the fishing window (score.score_target over the sourced knowledge base).
  2. The angler's own evidence on this lake raises a target: saved waypoints whose type
     or feature names it. A catch alone never proves structure, so catches only nudge
     the lure choice toward what this angler has caught fish on here.
  3. Lures follow the targets: the primary must suit the leading target; the pivot is a
     different presentation family that suits one of the chosen targets, chosen on fit and
     conditions, never "the fast one" by default (a slow primary can pivot to another slow
     bait, a suspending bait for suspended fish, a different retrieve). Lures the
     angler picked are kept; a weak fit is flagged, never silently replaced.
  4. A timeline of checkpoints that always fits inside the window: a short trip gets
     fewer targets and an early pivot check; a long one gets room for another area.

Never invents locations: a target is "identified" only when a saved waypoint supports
it, otherwise "exploratory" (the plan says what to look for). Quick Pick does not use
this module: it stays a general recommendation for the conditions.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.engine import kb
from app.engine.conditions import Conditions
from app.engine.score import FAST, color_shortlist, score_lure, score_target, terminal_for

# Saved waypoint type / feature -> knowledge-base target types it supports
CATEGORY_TARGETS: Dict[str, List[str]] = {
    "dock": ["docks"],
    "laydown": ["laydowns"],
    "brush": ["brush piles"],
    "grass": ["grass edges"],
    "rock": ["riprap", "hard-bottom transitions"],
}
TAG_TARGETS: Dict[str, List[str]] = {
    "point": ["offshore points", "transitions"],
    "hump": ["deep offshore structure"],
    "channel": ["creek channels", "channel swings"],
    "break": ["depth breaks"],
    "flat": ["flats"],
    "creek mouth": ["creek channels"],
}

EVIDENCE_BOOST = 2.0        # a saved waypoint of this type on this lake
EVIDENCE_BOOST_MAX = 3.0    # several waypoints don't outweigh the season
TARGET_FIT_BONUS = 2.5      # lure suits the target it's being chosen for
CATCH_LURE_BONUS = 0.75     # the angler has caught fish on this lure here (per catch, capped)
CATCH_LURE_BONUS_MAX = 1.5


@dataclass
class Window:
    start: datetime          # lake-local, timezone-aware
    end: datetime

    @property
    def minutes(self) -> int:
        return max(0, int((self.end - self.start).total_seconds() // 60))


@dataclass
class Evidence:
    """What the angler has saved on this lake (never inferred from the outline)."""
    waypoints: List[Dict[str, Any]] = field(default_factory=list)   # {id, name, category, tags, depth_ft}
    catch_lures: List[str] = field(default_factory=list)            # lures of catches on this lake, newest first


def target_count(minutes: int) -> int:
    """How many target types a trip of this length can work well."""
    if minutes <= 120:
        return 2
    if minutes <= 270:
        return 3
    if minutes <= 420:
        return 4
    return 5


def evidence_for(target: str, ev: Evidence) -> List[Dict[str, Any]]:
    """Saved waypoints that support a target type."""
    out = []
    for w in ev.waypoints:
        cats = CATEGORY_TARGETS.get(str(w.get("category") or "").lower(), [])
        tags = [t for tag in (w.get("tags") or []) for t in TAG_TARGETS.get(str(tag).lower(), [])]
        if target in cats or target in tags:
            out.append({"id": w.get("id"), "name": w.get("name"), "depth_ft": w.get("depth_ft")})
    return out


def rank_targets(c: Conditions, ev: Evidence, allowed: Optional[Sequence[str]] = None) -> Tuple[List[Dict[str, Any]], Dict[str, str]]:
    allowed_set = set(allowed) if allowed else None
    scored = [score_target(n, c, allowed_set) for n in kb.targets()]
    excluded = {t["target"]: t["excluded"] for t in scored if "excluded" in t}
    ranked = []
    for t in scored:
        if "score" not in t:
            continue
        support = evidence_for(t["target"], ev)
        boost = min(EVIDENCE_BOOST_MAX, EVIDENCE_BOOST * len(support)) if support else 0.0
        e = kb.targets()[t["target"]]
        ranked.append({**t, "score": round(t["score"] + boost, 2), "base_score": t["score"],
                       "evidence": "identified" if support else "exploratory", "waypoints": support,
                       "depth_ft": e.get("depth_ft")})
    ranked.sort(key=lambda t: (-t["score"], t["target"]))
    return ranked, excluded


def kb_lure_name(lure: Optional[str]) -> Optional[str]:
    """App lure ids ("lipless_crankbait", "flat_sided_crankbait") -> knowledge-base names."""
    if not lure:
        return None
    if lure in kb.lures():
        return lure
    name = lure.replace("_", " ").replace("flat sided", "flat-sided").strip().lower()
    return name if name in kb.lures() else lure


def _lure_targets(lure: str) -> List[str]:
    return list((kb.lures().get(lure) or {}).get("targets") or [])


def _catch_bonus(lure: str, ev: Evidence) -> float:
    n = sum(1 for l in ev.catch_lures if (l or "").strip().lower() == lure.lower())
    return min(CATCH_LURE_BONUS_MAX, CATCH_LURE_BONUS * n)


def _best_lure_for(targets: List[str], viable: List[Dict[str, Any]], ev: Evidence,
                   exclude_family: Optional[str] = None, prefer_fast: Optional[bool] = None) -> Optional[Dict[str, Any]]:
    best, best_score = None, float("-inf")
    for s in viable:
        if exclude_family and s["family"] == exclude_family:
            continue
        fits = [t for t in targets if t in _lure_targets(s["lure"])]
        if not fits:
            continue
        score = s["score"] + TARGET_FIT_BONUS + _catch_bonus(s["lure"], ev)
        if prefer_fast is not None and (s["family"] in FAST) == prefer_fast:
            score += 0.01   # only breaks exact ties: the pivot is a different presentation, not "the fast one"
        if score > best_score or (score == best_score and best and s["lure"] < best["lure"]):
            best, best_score = {**s, "fits": fits}, score
    return best


def _pattern(s: Dict[str, Any], c: Conditions, chosen: List[str], lake_name: Optional[str]) -> Dict[str, Any]:
    term = terminal_for(s["lure"], c)
    fits = [t for t in chosen if t in _lure_targets(s["lure"])]
    return {**s, **term, "targets": fits or chosen[:1], "weak_target_fit": not fits,
            "colors": color_shortlist(s["lure"], c, term.get("soft_plastic"), lake_name=lake_name)}


def _fmt(t: datetime) -> str:
    return t.strftime("%-I:%M %p")


def timeline(w: Window, primary: Dict[str, Any], pivot: Dict[str, Any], targets: List[str]) -> List[Dict[str, Any]]:
    """Checkpoints inside the window. Times are when to reassess, not orders to switch:
    a productive pattern keeps going."""
    m = w.minutes
    at = lambda f: w.start + timedelta(minutes=round(m * f / 5) * 5)   # 5-minute steps
    t1, t2 = targets[0], (targets[1] if len(targets) > 1 else targets[0])
    steps = [{"at": w.start, "kind": "start", "lure": primary["lure"], "target": t1}]
    if m <= 120:
        steps += [{"at": at(0.4), "kind": "check", "lure": pivot["lure"], "target": t2},
                  {"at": at(0.8), "kind": "finish", "lure": None, "target": None}]
    elif m <= 420:
        steps += [{"at": at(0.35), "kind": "check", "lure": pivot["lure"], "target": t2},
                  {"at": at(0.7), "kind": "revisit", "lure": None, "target": targets[2] if len(targets) > 2 else t1},
                  {"at": at(0.92), "kind": "finish", "lure": None, "target": None}]
    else:
        steps += [{"at": at(0.25), "kind": "check", "lure": pivot["lure"], "target": t2},
                  {"at": at(0.5), "kind": "move", "lure": None, "target": targets[2] if len(targets) > 2 else t1},
                  {"at": at(0.75), "kind": "revisit", "lure": None, "target": targets[3] if len(targets) > 3 else t1},
                  {"at": at(0.94), "kind": "finish", "lure": None, "target": None}]
    out = []
    for s in steps:
        t = min(max(s["at"], w.start), w.end)
        out.append({**s, "at": t.isoformat(), "label": _fmt(t)})
    out.append({"at": w.end.isoformat(), "label": _fmt(w.end), "kind": "end", "lure": None, "target": None})
    return out


def select_strategy(c: Conditions, *, window: Window, evidence: Optional[Evidence] = None,
                    allowed_targets: Optional[Sequence[str]] = None, user_primary: Optional[str] = None,
                    user_pivot: Optional[str] = None, lake_name: Optional[str] = None,
                    limited_travel: bool = False) -> Dict[str, Any]:
    """The plan's strategy: targets first, then lures, then a timeline inside the window."""
    ev = evidence or Evidence()
    user_primary, user_pivot = kb_lure_name(user_primary), kb_lure_name(user_pivot)
    if window.minutes <= 0:
        raise ValueError("the fishing window must end after it starts")
    ranked, excluded_targets = rank_targets(c, ev, allowed_targets)
    if not ranked:
        raise RuntimeError("engine: no viable targets for these conditions")
    n = target_count(window.minutes) - (1 if limited_travel and window.minutes > 120 else 0)
    chosen = [t["target"] for t in ranked[:max(1, n)]]

    scored = [score_lure(l, c) for l in kb.lures()]
    viable = sorted([s for s in scored if "score" in s], key=lambda s: (-s["score"], s["lure"]))
    by_name = {s["lure"]: s for s in scored}
    notes: List[str] = []

    # Primary: the angler's lure, else the best lure for the leading target
    if user_primary:
        s = by_name.get(user_primary) or {"lure": user_primary, "score": 0.0, "family": (kb.lures().get(user_primary) or {}).get("family"),
                                            "reasons": [], "targets": _lure_targets(user_primary), "depth_ft": None}
        if "excluded" in s:
            notes.append(f"{user_primary}: {s['excluded']}. Kept because you chose it.")
            s = {"lure": user_primary, "score": 0.0, "family": (kb.lures().get(user_primary) or {}).get("family"),
                 "reasons": [], "targets": _lure_targets(user_primary), "depth_ft": None}
        primary = s
        fit_targets = [t["target"] for t in ranked if t["target"] in _lure_targets(user_primary)]
        if fit_targets:
            chosen = list(dict.fromkeys(fit_targets[:2] + chosen))[:max(1, n)]
        else:
            notes.append(f"None of today's likely targets suit a {user_primary} well.")
    else:
        primary = _best_lure_for(chosen[:1], viable, ev) or _best_lure_for(chosen, viable, ev) or viable[0]

    # Pivot: the angler's, else a different family (opposite speed preferred) for the other targets
    if user_pivot:
        pivot = by_name.get(user_pivot) if "score" in (by_name.get(user_pivot) or {}) else {
            "lure": user_pivot, "score": 0.0, "family": (kb.lures().get(user_pivot) or {}).get("family"),
            "reasons": [], "targets": _lure_targets(user_pivot), "depth_ft": None}
    else:
        rest = chosen[1:] or chosen
        pivot = (_best_lure_for(rest, viable, ev, exclude_family=primary.get("family"), prefer_fast=primary.get("family") not in FAST)
                 or _best_lure_for(chosen, viable, ev, exclude_family=primary.get("family"))
                 or next((s for s in viable if s["lure"] != primary["lure"]), viable[0]))

    p, v = _pattern(primary, c, chosen, lake_name), _pattern(pivot, c, chosen, lake_name)
    t_by = {t["target"]: t for t in ranked}
    return {
        "version": "strategy-2026.12-v1",
        "conditions": c.as_dict(),
        "window": {"start": window.start.isoformat(), "end": window.end.isoformat(), "minutes": window.minutes},
        "targets": [t_by[t] for t in chosen],
        "has_mapped_targets": any(t_by[t]["evidence"] == "identified" for t in chosen),
        "primary": p,
        "secondary": v,
        "timeline": timeline(window, p, v, chosen),
        "limited_travel": limited_travel,
        "notes": notes,
        "excluded_targets": excluded_targets,
    }
