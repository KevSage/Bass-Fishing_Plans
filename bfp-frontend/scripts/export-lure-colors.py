"""Export the colours plans choose from, per lure, for the Library's lure page.

Reads apps/api/app/canon/pools.py (LURE_COLOR_POOL_MAP and COLOR_DESCRIPTIONS) and writes
src/data/lure-colors-guide.json: each lure's colour pool in the server's order, and for each
colour the water it suits (a short tag read from its description) plus that description.
Re-run after the pools change; the app never edits the JSON by hand.

    ../apps/api/.venv/bin/python scripts/export-lure-colors.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps" / "api"))
from app.canon import pools  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "src" / "data" / "lure-colors-guide.json"


def tag(desc: str) -> str | None:
    d = desc.lower()
    if re.search(r"muddy|dirty|murky", d):
        return "Muddy water"
    if re.search(r"clear[- ]to[- ]stained|clear to stained", d):
        return "Clear to stained"
    if re.search(r"most water|any water|wide range", d):
        return "Any water"
    if "stained" in d or "off-colored" in d or "dirtier" in d:
        return "Stained water"
    if re.search(r"gin-clear|ultra-clear|clear water|clean conditions|extreme clarity|clear", d):
        return "Clear water"
    if "low light" in d or "night" in d:
        return "Low light"
    return None


def main() -> None:
    # Server keys are names ("flat-sided crankbait"); the app uses ids ("flat_sided_crankbait").
    lures = {re.sub(r"[ -]", "_", k): list(v) for k, v in pools.LURE_COLOR_POOL_MAP.items()}
    used = sorted({c for v in lures.values() for c in v} | set(pools.RIG_COLORS))
    colors = {}
    for c in used:
        desc = pools.COLOR_DESCRIPTIONS.get(c, "")
        colors[c] = {"tag": tag(desc) if desc else None, "note": re.sub(r"^Choose [^ ]+( [^ ]+)? ", "", desc) if desc else None}
    lures["dropshot"] = list(pools.RIG_COLORS)   # the worm rig; the minnow rig has no picture yet
    OUT.write_text(json.dumps({"lures": lures, "colors": colors}, indent=1, sort_keys=True) + "\n")
    print(f"wrote {OUT.name}: {len(lures)} lures, {len(colors)} colours, untagged: {[c for c, v in colors.items() if not v['tag']]}")


if __name__ == "__main__":
    main()
