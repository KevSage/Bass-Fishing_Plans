# apps/api/app/services/display_names.py
"""
Names anglers see (Dec 30 2026). Internal lure keys stay as they are (e.g. "whopper plopper" in
pools, knowledge, stored catches and plans), but text shown to anglers uses generic names, never
a trademark: the plan writer is told so, and its prose is cleaned as a backstop.
"""
from __future__ import annotations

import re
from typing import Any

# key -> generic name for prose
GENERIC = {"whopper plopper": "plopping bait"}
_PATTERNS = [(re.compile(r"\bwhopper[\s-]*plopper(s?)\b", re.I), "plopping bait")]
# Fields that carry internal identifiers, not prose
_ID_KEYS = {"base_lure", "lure", "lure_id", "id", "lures"}

PROMPT_NOTE = ("\nNAMES: never write brand or trademarked lure names in any text. Call the 'whopper plopper' a "
               "'plopping bait' (keep the base_lure value exactly as given).\n")


def generic_text(s: str) -> str:
    for pat, repl in _PATTERNS:
        s = pat.sub(lambda m: repl + ("s" if m.group(1) else ""), s)
    return s


def scrub_plan_text(obj: Any, key: str | None = None) -> Any:
    """Replace trademarked lure names in every prose string; identifier fields are left alone."""
    if key in _ID_KEYS:
        return obj
    if isinstance(obj, str):
        return generic_text(obj)
    if isinstance(obj, list):
        return [scrub_plan_text(x, key) for x in obj]
    if isinstance(obj, dict):
        return {k: scrub_plan_text(v, k) for k, v in obj.items()}
    return obj
