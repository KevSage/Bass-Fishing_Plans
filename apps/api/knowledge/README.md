# Clarity bass knowledge base

Structured, sourced fishing knowledge that the strategy engine will score from.
Every claim cites a source. Unverified ideas don't go in.

- `lures/<lure>.yaml` — when a lure fits: water temp, clarity, wind, light, fronts, season, depth, retrieve
- `rules/*.yaml` — cross-cutting rules (color selection, conditions, targets)
- Confidence: `consensus` (several independent sources agree), `pro` (named pro / guide),
  `contested` (sources disagree — scorer uses a smaller weight)

- `targets/<target>.yaml` — season fit, depth, wind/light/front scores, hard `requires` gates (wind, current, cover)
- `colors/*.yaml` — clarity→tag mapping, seasonal shifts, forage matching, recommended pools per lure type

Status (Nov 28, 2026): 30/30 lures, 18/18 targets, colors done. Not yet read by the engine —
the scoring engine (next step) will load these files. Known gaps are listed in each file's `gaps:` field.
