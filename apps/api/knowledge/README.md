# Clarity bass knowledge base

Structured, sourced fishing knowledge that the strategy engine will score from.
Every claim cites a source. Unverified ideas don't go in.

- `lures/<lure>.yaml` — when a lure fits: water temp, clarity, wind, light, fronts, season, depth, retrieve
- `rules/*.yaml` — cross-cutting rules (color selection, conditions, targets)
- Confidence: `consensus` (several independent sources agree), `pro` (named pro / guide),
  `contested` (sources disagree — scorer uses a smaller weight)

Status: PILOT (Nov 28, 2026) — chatterbait + color-by-clarity. Not yet read by the engine.
