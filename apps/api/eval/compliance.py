"""Automatic rule compliance: does a plan break a hard rule in the knowledge base?

Usage: python -m eval.compliance eval/results/<run>   (works on any saved run, incl. the baseline)
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List

API_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_DIR))

from app.canon.target_definitions import filter_targets_by_access  # noqa: E402
from app.engine import kb  # noqa: E402
from app.engine.conditions import derive  # noqa: E402
from app.engine.score import score_lure, score_target  # noqa: E402
from eval.scenarios import SCENARIOS  # noqa: E402

BY_ID = {s["id"]: s for s in SCENARIOS}


def violations(result: Dict[str, Any]) -> List[str]:
    scn = BY_ID.get(result.get("scenario"))
    if not scn or not result.get("ok"):
        return []
    c = derive(scn["weather"], scn["phase"], scn["access"])
    allowed = set(filter_targets_by_access(scn["access"]))
    out = []
    for key in ("primary", "secondary"):
        p = result.get(key) or {}
        lure = p.get("lure")
        if lure in kb.lures():
            r = score_lure(lure, c)
            if "excluded" in r:
                out.append(f"lure: {lure} — {r['excluded']}")
        for t in p.get("targets") or []:
            if t in kb.targets():
                r = score_target(t, c, allowed)
                if "excluded" in r:
                    out.append(f"target: {t} — {r['excluded']}")
    return out


def summarize(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    ind = [r for r in results if r.get("mode") == "independent" and r.get("ok")]
    per_plan = [violations(r) for r in ind]
    flat = Counter(v.split(" — ")[0] + " — " + v.split(" — ")[1].split(" (")[0] for vs in per_plan for v in vs)
    return {"plans": len(ind), "plans_with_violation": sum(1 for v in per_plan if v),
            "total_violations": sum(len(v) for v in per_plan), "top": flat.most_common(12)}


if __name__ == "__main__":
    run = Path(sys.argv[1])
    rows = [json.loads(l) for l in (run / "raw.jsonl").read_text().splitlines()]
    s = summarize(rows)
    print(f"{run.name}: {s['plans_with_violation']}/{s['plans']} plans break a KB rule "
          f"({s['total_violations']} violations)")
    for v, n in s["top"]:
        print(f"  {n:3}× {v}")
