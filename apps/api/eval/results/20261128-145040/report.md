# Strategy engine harness — 2026-11-28 14:59

Model: `gpt-4o-mini` · scenarios: 22 · independent plans: 66 (failed: 1) · median 16.5s, max 92.9s

## Variety (independent runs, fresh user, no recent-lure bans)

- Distinct primary lures: **11** · distinct secondary: **15** · distinct overall: **18**
- Primary-lure entropy: **3.29 bits** (higher = more varied; 3.46 would be perfectly even)

| Primary lure | Plans | Share |
|---|---|---|
| spinnerbait | 12 | 18% |
| shaky head | 11 | 17% |
| ned rig | 6 | 9% |
| flat-sided crankbait | 6 | 9% |
| chatterbait | 6 | 9% |
| dropshot | 6 | 9% |
| football jig | 6 | 9% |
| jerkbait | 3 | 5% |
| wacky rig | 3 | 5% |
| popping frog | 3 | 5% |
| neko rig | 3 | 5% |

## Per scenario

| ID | Phase | Conditions | Primary picks (n) | Secondary picks (n) | Modal share |
|---|---|---|---|---|---|
| W1 | winter | Cold, stable, bluebird (boat, water 45°F) | jerkbait (3) | dropshot (3) | 100% |
| W2 | winter | Post-cold-front, high pressure (boat, water 43°F) | ned rig (3) | lipless crankbait (3) | 100% |
| W3 | winter | Warm spell, windy, cloudy (boat, water 52°F) | flat-sided crankbait (3) | football jig (3) | 100% |
| W4 | winter | Cold rain, muddy runoff (boat, water 47°F) | flat-sided crankbait (3) | football jig (3) | 100% |
| P1 | prespawn | Warming, windy, cloudy (boat, water 54°F) | spinnerbait (3) | football jig (3) | 100% |
| P2 | prespawn | Stable, sunny, calm (boat, water 57°F) | shaky head (3) | jerkbait (3) | 100% |
| P3 | prespawn | Cold-front setback (boat, water 51°F) | ned rig (3) | flat-sided crankbait (3) | 100% |
| P4 | prespawn | After heavy rain, stained (boat, water 58°F) | chatterbait (3) | whopper plopper (3) | 100% |
| S1 | spawn | Calm, sunny, stable (boat, water 65°F) | wacky rig (3) | popper (3) | 100% |
| S2 | spawn | Windy, overcast (boat, water 66°F) | spinnerbait (3) | wacky rig (3) | 100% |
| S3 | spawn | Florida winter spawn, post-front (boat, water 63°F) | shaky head (2) | spinnerbait (2) | 100% |
| PS1 | postspawn | Early summer calm morning (boat, water 71°F) | shaky head (3) | deep crankbait (3) | 100% |
| PS2 | postspawn | Windy, partly cloudy (boat, water 73°F) | chatterbait (3) | neko rig (3) | 100% |
| SU1 | summer | Hot, calm, bluebird (boat, water 85°F) | dropshot (3) | deep crankbait (3) | 100% |
| SU2 | summer | Overcast, breezy (boat, water 82°F) | football jig (3) | popping frog (3) | 100% |
| SU3 | summer | After thunderstorm, muddy (boat, water 83°F) | popping frog (3) | texas rig (3) | 100% |
| SU4 | summer | Hot, calm, bluebird — BANK (bank, water 85°F) | dropshot (3) | popping frog (3) | 100% |
| SU5 | summer | Northern summer, breezy (boat, water 72°F) | football jig (3) | spinnerbait (3) | 100% |
| F1 | fall | Cooling, windy, cloudy (boat, water 68°F) | spinnerbait (3) | whopper plopper (3) | 100% |
| F2 | fall | Stable, sunny (boat, water 64°F) | neko rig (3) | paddle tail swimbait (3) | 100% |
| F3 | fall | Late fall, post-front (boat, water 55°F) | shaky head (3) | shallow crankbait (3) | 100% |
| F4 | fall | Cooling, windy, cloudy — BANK (bank, water 68°F) | spinnerbait (3) | whopper plopper (3) | 100% |

## Condition sensitivity

Does the top pick change when conditions change within a phase? (distinct modal primary lures / scenarios in phase)

- **winter**: 3/4 — jerkbait, ned rig, flat-sided crankbait, flat-sided crankbait
- **prespawn**: 4/4 — spinnerbait, shaky head, ned rig, chatterbait
- **spawn**: 3/3 — wacky rig, spinnerbait, shaky head
- **postspawn**: 2/2 — shaky head, chatterbait
- **summer**: 3/5 — dropshot, football jig, popping frog, dropshot, football jig
- **fall**: 3/4 — spinnerbait, neko rig, shaky head, spinnerbait

## Back-to-back regenerations (production repetition bans active)

- **W1** (Cold, stable, bluebird): jerkbait → ned rig → FAIL
- **P1** (Warming, windy, cloudy): spinnerbait → spinnerbait → flat-sided crankbait
- **SU1** (Hot, calm, bluebird): dropshot → shaky head → neko rig

## Rule compliance (knowledge base hard rules)

- **0/65** plans break at least one rule (0 violations)

Engine: Decision Engine 2.0 (ENGINE_V2=1)

## Failures

- 2× no plan returned
