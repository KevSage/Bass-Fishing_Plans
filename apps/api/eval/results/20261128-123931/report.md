# Strategy engine harness — 2026-11-28 12:52

Model: `gpt-4o-mini` · scenarios: 22 · independent plans: 110 (failed: 0) · median 18.9s, max 79.7s

## Variety (independent runs, fresh user, no recent-lure bans)

- Distinct primary lures: **9** · distinct secondary: **9** · distinct overall: **12**
- Primary-lure entropy: **2.60 bits** (higher = more varied; 3.17 would be perfectly even)

| Primary lure | Plans | Share |
|---|---|---|
| chatterbait | 37 | 34% |
| jerkbait | 28 | 25% |
| lipless crankbait | 10 | 9% |
| texas rig | 10 | 9% |
| blade bait | 9 | 8% |
| casting jig | 7 | 6% |
| wacky rig | 6 | 5% |
| shaky head | 2 | 2% |
| spinnerbait | 1 | 1% |

## Per scenario

| ID | Phase | Conditions | Primary picks (n) | Secondary picks (n) | Modal share |
|---|---|---|---|---|---|
| W1 | winter | Cold, stable, bluebird (boat, water 45°F) | blade bait (4), jerkbait (1) | football jig (5) | 80% |
| W2 | winter | Post-cold-front, high pressure (boat, water 43°F) | jerkbait (4), blade bait (1) | football jig (5) | 80% |
| W3 | winter | Warm spell, windy, cloudy (boat, water 52°F) | jerkbait (5) | football jig (5) | 100% |
| W4 | winter | Cold rain, muddy runoff (boat, water 47°F) | blade bait (4), jerkbait (1) | football jig (5) | 80% |
| P1 | prespawn | Warming, windy, cloudy (boat, water 54°F) | jerkbait (5) | football jig (5) | 100% |
| P2 | prespawn | Stable, sunny, calm (boat, water 57°F) | lipless crankbait (3), jerkbait (2) | football jig (3), texas rig (2) | 60% |
| P3 | prespawn | Cold-front setback (boat, water 51°F) | jerkbait (5) | football jig (5) | 100% |
| P4 | prespawn | After heavy rain, stained (boat, water 58°F) | jerkbait (5) | football jig (4), texas rig (1) | 100% |
| S1 | spawn | Calm, sunny, stable (boat, water 65°F) | casting jig (3), texas rig (2) | dropshot (3), chatterbait (2) | 60% |
| S2 | spawn | Windy, overcast (boat, water 66°F) | casting jig (3), texas rig (2) | chatterbait (3), jerkbait (1), blade bait (1) | 60% |
| S3 | spawn | Florida winter spawn, post-front (boat, water 63°F) | texas rig (4), casting jig (1) | dropshot (3), wacky rig (1), chatterbait (1) | 80% |
| PS1 | postspawn | Early summer calm morning (boat, water 71°F) | wacky rig (3), texas rig (2) | chatterbait (4), dropshot (1) | 60% |
| PS2 | postspawn | Windy, partly cloudy (boat, water 73°F) | wacky rig (3), shaky head (2) | chatterbait (4), ned rig (1) | 60% |
| SU1 | summer | Hot, calm, bluebird (boat, water 85°F) | chatterbait (5) | football jig (3), texas rig (2) | 100% |
| SU2 | summer | Overcast, breezy (boat, water 82°F) | chatterbait (5) | football jig (4), texas rig (1) | 100% |
| SU3 | summer | After thunderstorm, muddy (boat, water 83°F) | chatterbait (5) | football jig (3), casting jig (2) | 100% |
| SU4 | summer | Hot, calm, bluebird — BANK (bank, water 85°F) | chatterbait (5) | casting jig (2), football jig (2), texas rig (1) | 100% |
| SU5 | summer | Northern summer, breezy (boat, water 72°F) | chatterbait (5) | football jig (4), casting jig (1) | 100% |
| F1 | fall | Cooling, windy, cloudy (boat, water 68°F) | chatterbait (3), spinnerbait (1), lipless crankbait (1) | football jig (4), texas rig (1) | 60% |
| F2 | fall | Stable, sunny (boat, water 64°F) | chatterbait (5) | football jig (3), casting jig (1), texas rig (1) | 100% |
| F3 | fall | Late fall, post-front (boat, water 55°F) | lipless crankbait (5) | football jig (5) | 100% |
| F4 | fall | Cooling, windy, cloudy — BANK (bank, water 68°F) | chatterbait (4), lipless crankbait (1) | football jig (4), casting jig (1) | 80% |

## Condition sensitivity

Does the top pick change when conditions change within a phase? (distinct modal primary lures / scenarios in phase)

- **winter**: 2/4 — blade bait, jerkbait, jerkbait, blade bait
- **prespawn**: 2/4 — jerkbait, lipless crankbait, jerkbait, jerkbait
- **spawn**: 2/3 — casting jig, casting jig, texas rig
- **postspawn**: 1/2 — wacky rig, wacky rig
- **summer**: 1/5 — chatterbait, chatterbait, chatterbait, chatterbait, chatterbait
- **fall**: 2/4 — chatterbait, chatterbait, lipless crankbait, chatterbait

## Back-to-back regenerations (production repetition bans active)

- **W1** (Cold, stable, bluebird): blade bait → jerkbait → blade bait → blade bait → blade bait
- **P1** (Warming, windy, cloudy): jerkbait → blade bait → lipless crankbait → chatterbait → jerkbait
- **SU1** (Hot, calm, bluebird): chatterbait → spinnerbait → lipless crankbait → swim jig → chatterbait
