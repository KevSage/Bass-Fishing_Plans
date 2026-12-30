"""Export the researched target knowledge for the app's Targets library.

Reads apps/api/knowledge/targets/*.yaml (seasons, depth, wind, light, sources) and
apps/api/knowledge/lures/*.yaml (each lure's `targets`), and writes
src/data/targets-knowledge.json. The app never edits this file by hand: re-run after the
knowledge changes.

    ../apps/api/.venv/bin/python scripts/export-targets.py
"""
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
KNOW = ROOT / "apps" / "api" / "knowledge"
OUT = Path(__file__).resolve().parents[1] / "src" / "data" / "targets-knowledge.json"

SEASONS = ["winter", "prespawn", "spawn", "postspawn", "summer", "fall"]


def key(name: str) -> str:
    return name.strip().lower().replace("-", " ").replace("_", " ")


def main() -> None:
    lures_by_target: dict[str, list[str]] = {}
    for f in sorted((KNOW / "lures").glob("*.yaml")):
        d = yaml.safe_load(f.read_text()) or {}
        for t in d.get("targets") or []:
            lures_by_target.setdefault(key(t), []).append(f.stem)

    out = {}
    for f in sorted((KNOW / "targets").glob("*.yaml")):
        d = yaml.safe_load(f.read_text()) or {}
        tid = f.stem
        seasons = {s: (d.get("seasons") or {}).get(s, "unknown") for s in SEASONS}
        depth = d.get("depth_ft") or None
        out[tid] = {
            "seasons": seasons,
            "depth_ft": depth,
            "wind": d.get("wind") or {},
            "light": d.get("light") or {},
            "lures": lures_by_target.get(key(d.get("target") or tid), []),
            "sources": [{"id": k, "url": v} for k, v in (d.get("sources") or {}).items()],
        }
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(f"wrote {len(out)} targets to {OUT.relative_to(ROOT)}")
    for tid, v in out.items():
        print(f"  {tid:26} lures={len(v['lures'])} sources={len(v['sources'])}")


if __name__ == "__main__":
    main()
