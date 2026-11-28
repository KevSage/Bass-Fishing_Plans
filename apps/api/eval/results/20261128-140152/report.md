# Strategy engine harness — 2026-11-28 14:19

Model: `gpt-4o-mini` · scenarios: 22 · independent plans: 66 (failed: 18) · median 19.7s, max 101.7s

## Variety (independent runs, fresh user, no recent-lure bans)

- Distinct primary lures: **9** · distinct secondary: **14** · distinct overall: **18**
- Primary-lure entropy: **2.91 bits** (higher = more varied; 3.17 would be perfectly even)

| Primary lure | Plans | Share |
|---|---|---|
| spinnerbait | 12 | 25% |
| ned rig | 9 | 19% |
| chatterbait | 6 | 12% |
| dropshot | 6 | 12% |
| neko rig | 5 | 10% |
| jerkbait | 3 | 6% |
| shaky head | 3 | 6% |
| texas rig | 3 | 6% |
| shallow crankbait | 1 | 2% |

## Per scenario

| ID | Phase | Conditions | Primary picks (n) | Secondary picks (n) | Modal share |
|---|---|---|---|---|---|
| W1 | winter | Cold, stable, bluebird (boat, water 45°F) | jerkbait (3) | dropshot (3) | 100% |
| W2 | winter | Post-cold-front, high pressure (boat, water 43°F) | ned rig (3) | lipless crankbait (3) | 100% |
| W3 | winter | Warm spell, windy, cloudy | — all failed — | | |
| W4 | winter | Cold rain, muddy runoff | — all failed — | | |
| P1 | prespawn | Warming, windy, cloudy | — all failed — | | |
| P2 | prespawn | Stable, sunny, calm (boat, water 57°F) | ned rig (3) | jerkbait (3) | 100% |
| P3 | prespawn | Cold-front setback (boat, water 51°F) | ned rig (3) | flat-sided crankbait (3) | 100% |
| P4 | prespawn | After heavy rain, stained (boat, water 58°F) | chatterbait (3) | casting jig (3) | 100% |
| S1 | spawn | Calm, sunny, stable | — all failed — | | |
| S2 | spawn | Windy, overcast (boat, water 66°F) | spinnerbait (3) | texas rig (3) | 100% |
| S3 | spawn | Florida winter spawn, post-front (boat, water 63°F) | shaky head (3) | shallow crankbait (3) | 100% |
| PS1 | postspawn | Early summer calm morning (boat, water 71°F) | neko rig (3) | deep crankbait (3) | 100% |
| PS2 | postspawn | Windy, partly cloudy (boat, water 73°F) | chatterbait (3) | neko rig (3) | 100% |
| SU1 | summer | Hot, calm, bluebird (boat, water 85°F) | dropshot (3) | deep crankbait (3) | 100% |
| SU2 | summer | Overcast, breezy (boat, water 82°F) | spinnerbait (3) | neko rig (3) | 100% |
| SU3 | summer | After thunderstorm, muddy (boat, water 83°F) | texas rig (3) | hollow body frog (3) | 100% |
| SU4 | summer | Hot, calm, bluebird — BANK (bank, water 85°F) | dropshot (3) | hollow body frog (3) | 100% |
| SU5 | summer | Northern summer, breezy (boat, water 72°F) | shallow crankbait (1) | football jig (1) | 100% |
| F1 | fall | Cooling, windy, cloudy (boat, water 68°F) | spinnerbait (3) | walking bait (3) | 100% |
| F2 | fall | Stable, sunny (boat, water 64°F) | neko rig (2) | paddle tail swimbait (2) | 100% |
| F3 | fall | Late fall, post-front | — all failed — | | |
| F4 | fall | Cooling, windy, cloudy — BANK (bank, water 68°F) | spinnerbait (3) | buzzbait (3) | 100% |

## Condition sensitivity

Does the top pick change when conditions change within a phase? (distinct modal primary lures / scenarios in phase)

- **winter**: 2/2 — jerkbait, ned rig
- **prespawn**: 2/3 — ned rig, ned rig, chatterbait
- **spawn**: 2/2 — spinnerbait, shaky head
- **postspawn**: 2/2 — neko rig, chatterbait
- **summer**: 4/5 — dropshot, spinnerbait, texas rig, dropshot, shallow crankbait
- **fall**: 2/3 — spinnerbait, neko rig, spinnerbait

## Back-to-back regenerations (production repetition bans active)

- **W1** (Cold, stable, bluebird): jerkbait → FAIL → FAIL
- **P1** (Warming, windy, cloudy): FAIL → FAIL → spinnerbait
- **SU1** (Hot, calm, bluebird): dropshot → neko rig → dropshot

## Rule compliance (knowledge base hard rules)

- **0/48** plans break at least one rule (0 violations)

Engine: Decision Engine 2.0 (ENGINE_V2=1)

## Failures

- 22× no plan returned
