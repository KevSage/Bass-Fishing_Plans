"""
Strategy-engine harness: run fixed scenarios through the real plan engine and
measure lure variety, condition sensitivity, failures and latency.

Usage (from apps/api):
    python -m eval.run_harness                 # all scenarios x 5 runs + chained sim
    python -m eval.run_harness --runs 3 --only W1,P1
    python -m eval.run_harness --no-chained

Writes eval/results/<timestamp>/{raw.jsonl, report.md, review.csv}.
Needs OPENAI_API_KEY (read from apps/api/.env if not already set). Costs real
API calls: ~22 scenarios x 5 runs + 3 x 5 chained ~= 125 plans.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import math
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

API_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_DIR))


def _load_env() -> None:
    env = API_DIR / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env()

from app.services.llm_plan_service import generate_llm_plan_with_retries  # noqa: E402
from eval.scenarios import CHAINED_IDS, SCENARIOS  # noqa: E402


def _lure(pattern: Optional[Dict[str, Any]]) -> Optional[str]:
    return (pattern or {}).get("base_lure")


def _summary(plan: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not plan:
        return {"ok": False}
    out: Dict[str, Any] = {"ok": True}
    for key in ("primary", "secondary"):
        p = plan.get(key) or {}
        colors = p.get("color_recommendations") or []
        out[key] = {
            "lure": p.get("base_lure"),
            "presentation": p.get("presentation"),
            "plastic": p.get("soft_plastic") or p.get("trailer"),
            "colors": colors if isinstance(colors, list) else [colors],
            "targets": p.get("targets") or [],
        }
    return out


async def run_one(scn: Dict[str, Any], recent_p=None, recent_s=None, regen=None) -> Dict[str, Any]:
    t0 = time.time()
    plan, error = None, None
    try:
        plan = await generate_llm_plan_with_retries(
            weather=scn["weather"], phase=scn["phase"], location=scn["location"],
            latitude=scn["lat"], longitude=scn["lon"], access_type=scn["access"],
            is_member=True, current_lake_name=scn["location"],
            recent_primary_lures=recent_p or [], recent_secondary_lures=recent_s or [],
            regen_context=regen,
        )
    except Exception as e:  # record, don't abort the whole run
        error = f"{type(e).__name__}: {e}"
    return {"scenario": scn["id"], "seconds": round(time.time() - t0, 1),
            "error": error, "engine": bool(plan and plan.get("engine")), **_summary(plan)}


async def independent(scenarios, runs: int, concurrency: int) -> List[Dict[str, Any]]:
    sem = asyncio.Semaphore(concurrency)
    done = 0

    async def task(scn, i):
        nonlocal done
        async with sem:
            r = await run_one(scn)
        done += 1
        print(f"  [{done}/{len(scenarios) * runs}] {scn['id']} run {i + 1}: "
              f"{(r.get('primary') or {}).get('lure')} / {(r.get('secondary') or {}).get('lure')} ({r['seconds']}s)")
        return {**r, "mode": "independent", "run": i + 1}

    return await asyncio.gather(*(task(s, i) for s in scenarios for i in range(runs)))


async def chained(scenarios, runs: int) -> List[Dict[str, Any]]:
    """Back-to-back generations for one user, with the production repetition rule:
    the last 3 primary/secondary lures are passed as recent, plus last combination."""
    out = []
    for scn in scenarios:
        hist: List[Dict[str, Any]] = []
        for i in range(runs):
            recent = hist[-3:][::-1]
            recent_p = [h["p"] for h in recent if h["p"]]
            recent_s = [h["s"] for h in recent if h["s"]]
            regen = None
            if hist:
                regen = {"last_lake_name": scn["location"], "minutes_since_last_gen": 2,
                         "last_combination": (hist[-1]["p"], hist[-1]["s"]) if hist[-1]["p"] and hist[-1]["s"] else None}
            r = await run_one(scn, recent_p, recent_s, regen)
            p, s = (r.get("primary") or {}).get("lure"), (r.get("secondary") or {}).get("lure")
            hist.append({"p": p, "s": s})
            print(f"  [chained {scn['id']} #{i + 1}] banned={recent_p} -> {p} / {s}")
            out.append({**r, "mode": "chained", "run": i + 1, "banned_primary": recent_p})
    return out


def entropy_bits(counter: Counter) -> float:
    n = sum(counter.values())
    return -sum((c / n) * math.log2(c / n) for c in counter.values() if c) if n else 0.0


def write_report(outdir: Path, scenarios, results: List[Dict[str, Any]], model: str) -> None:
    by_id = {s["id"]: s for s in scenarios}
    ind = [r for r in results if r["mode"] == "independent"]
    ok = [r for r in ind if r.get("ok")]
    prim = Counter(r["primary"]["lure"] for r in ok)
    sec = Counter(r["secondary"]["lure"] for r in ok)
    both = prim + sec
    secs = sorted(r["seconds"] for r in ind)

    lines = [f"# Strategy engine harness — {datetime.now():%Y-%m-%d %H:%M}", "",
             f"Model: `{model}` · scenarios: {len(scenarios)} · independent plans: {len(ind)} "
             f"(failed: {len(ind) - len(ok)}) · median {secs[len(secs)//2] if secs else 0}s, "
             f"max {secs[-1] if secs else 0}s", "",
             "## Variety (independent runs, fresh user, no recent-lure bans)", "",
             f"- Distinct primary lures: **{len(prim)}** · distinct secondary: **{len(sec)}** · "
             f"distinct overall: **{len(both)}**",
             f"- Primary-lure entropy: **{entropy_bits(prim):.2f} bits** "
             f"(higher = more varied; {math.log2(len(prim)) if prim else 0:.2f} would be perfectly even)", ""]
    lines += ["| Primary lure | Plans | Share |", "|---|---|---|"]
    for lure, c in prim.most_common():
        lines.append(f"| {lure} | {c} | {c / len(ok):.0%} |")

    # Per-scenario stability + phase sensitivity
    lines += ["", "## Per scenario", "",
              "| ID | Phase | Conditions | Primary picks (n) | Secondary picks (n) | Modal share |", "|---|---|---|---|---|---|"]
    modal_by_phase: Dict[str, List[str]] = defaultdict(list)
    for sid, scn in by_id.items():
        rs = [r for r in ok if r["scenario"] == sid]
        if not rs:
            lines.append(f"| {sid} | {scn['phase']} | {scn['label']} | — all failed — | | |")
            continue
        pc = Counter(r["primary"]["lure"] for r in rs)
        sc = Counter(r["secondary"]["lure"] for r in rs)
        modal, mc = pc.most_common(1)[0]
        modal_by_phase[scn["phase"]].append(modal)
        fmt = lambda c: ", ".join(f"{k} ({v})" for k, v in c.most_common())
        lines.append(f"| {sid} | {scn['phase']} | {scn['label']} ({scn['access']}, water {scn['weather']['water_temp_f']}°F) "
                     f"| {fmt(pc)} | {fmt(sc)} | {mc / len(rs):.0%} |")

    lines += ["", "## Condition sensitivity", "",
              "Does the top pick change when conditions change within a phase? "
              "(distinct modal primary lures / scenarios in phase)", ""]
    for phase, modals in modal_by_phase.items():
        lines.append(f"- **{phase}**: {len(set(modals))}/{len(modals)} — {', '.join(modals)}")

    ch = [r for r in results if r["mode"] == "chained"]
    if ch:
        lines += ["", "## Back-to-back regenerations (production repetition bans active)", ""]
        for sid in dict.fromkeys(r["scenario"] for r in ch):
            seq = [f"{(r.get('primary') or {}).get('lure') or 'FAIL'}" for r in ch if r["scenario"] == sid]
            lines.append(f"- **{sid}** ({by_id[sid]['label']}): " + " → ".join(seq))

    from eval.compliance import summarize as _compliance
    comp = _compliance(results)
    lines += ["", "## Rule compliance (knowledge base hard rules)", "",
              f"- **{comp['plans_with_violation']}/{comp['plans']}** plans break at least one rule "
              f"({comp['total_violations']} violations)"]
    lines += [f"  - {n}× {v}" for v, n in comp["top"]]
    engine_on = any((r.get("engine") for r in results))
    lines += ["", f"Engine: {'Decision Engine 2.0 (ENGINE_V2=1)' if engine_on else 'LLM selection (baseline)'}"]

    errs = Counter((r.get("error") or "no plan returned") for r in results if not r.get("ok"))
    if errs:
        lines += ["", "## Failures", ""] + [f"- {n}× {e}" for e, n in errs.most_common()]
    (outdir / "report.md").write_text("\n".join(lines) + "\n")

    with open(outdir / "review.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["scenario", "phase", "conditions", "access", "water_f", "run",
                    "primary_lure", "primary_presentation", "primary_colors", "primary_targets",
                    "secondary_lure", "secondary_presentation",
                    "makes_sense (y/n)", "what_I_would_throw", "notes"])
        for r in ind:
            scn = by_id[r["scenario"]]
            p, s = r.get("primary") or {}, r.get("secondary") or {}
            w.writerow([scn["id"], scn["phase"], scn["label"], scn["access"], scn["weather"]["water_temp_f"], r["run"],
                        p.get("lure"), p.get("presentation"), "; ".join(map(str, p.get("colors") or [])),
                        "; ".join(map(str, p.get("targets") or [])), s.get("lure"), s.get("presentation"), "", "", ""])


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--only", default="", help="comma-separated scenario IDs")
    ap.add_argument("--concurrency", type=int, default=5)
    ap.add_argument("--no-chained", action="store_true")
    args = ap.parse_args()

    if not os.getenv("OPENAI_API_KEY"):
        sys.exit("OPENAI_API_KEY not set (looked in apps/api/.env)")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

    scenarios = [s for s in SCENARIOS if not args.only or s["id"] in args.only.split(",")]
    outdir = API_DIR / "eval" / "results" / datetime.now().strftime("%Y%m%d-%H%M%S")
    outdir.mkdir(parents=True, exist_ok=True)

    print(f"Model {model}: {len(scenarios)} scenarios x {args.runs} runs")
    results = await independent(scenarios, args.runs, args.concurrency)
    if not args.no_chained:
        chain_scns = [s for s in scenarios if s["id"] in CHAINED_IDS]
        if chain_scns:
            print("Chained regenerations:")
            results += await chained(chain_scns, args.runs)

    with open(outdir / "raw.jsonl", "w") as f:
        for r in results:
            f.write(json.dumps(r, default=str) + "\n")
    write_report(outdir, scenarios, results, model)
    print(f"\nReport: {outdir / 'report.md'}\nReview sheet: {outdir / 'review.csv'}")


if __name__ == "__main__":
    asyncio.run(main())
