# apps/api/app/services/plan_fields.py
"""
Short fields for the plan page headline (Dec 30 2026 design): each pattern's first cast as a
cadence ("Twitch, twitch, pause.") and a placement cue, and the pivot's switch signal ("if they
follow but won't commit"). The writer is asked for them; this keeps only well-formed ones, so a
bad field is dropped (the page then shows the plan's full sentence) rather than shown.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Optional


def _words(s: str) -> int:
    return len(re.findall(r"[A-Za-z0-9']+", s))


def clean_cadence(v: Any) -> Optional[str]:
    if not isinstance(v, str):
        return None
    s = " ".join(v.split()).strip().strip('"')
    if not s or len(s) > 40 or not 1 <= _words(s) <= 6:
        return None
    if s[-1] not in ".!":
        s += "."
    return s[0].upper() + s[1:]


def clean_cue(v: Any) -> Optional[str]:
    if not isinstance(v, str):
        return None
    s = " ".join(v.split()).strip().strip('"')
    if not s or len(s) > 140 or _words(s) > 20:
        return None
    if s[-1] not in ".!?":
        s += "."
    return s[0].upper() + s[1:]


def clean_signal(v: Any) -> Optional[str]:
    if not isinstance(v, str):
        return None
    s = " ".join(v.split()).strip().strip('"').rstrip(".!?:;,")
    if not s or len(s) > 60 or not 2 <= _words(s) <= 8:
        return None
    return s[0].lower() + s[1:]


def tidy_plan_fields(plan: Dict[str, Any]) -> Dict[str, Any]:
    for which in ("primary", "secondary"):
        p = plan.get(which)
        if not isinstance(p, dict):
            continue
        fc = p.get("first_cast")
        if isinstance(fc, dict):
            cad, cue = clean_cadence(fc.get("cadence")), clean_cue(fc.get("cue"))
            if cad:
                p["first_cast"] = {"cadence": cad, "cue": cue}
            else:
                p.pop("first_cast", None)
        else:
            p.pop("first_cast", None)
        if which == "secondary":
            sig = clean_signal(p.get("switch_signal"))
            if sig:
                p["switch_signal"] = sig
            else:
                p.pop("switch_signal", None)
        else:
            p.pop("switch_signal", None)
    return plan
