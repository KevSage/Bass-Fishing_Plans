"""
Local development only: make the local lake data match production so previews
show what users see (official USGS shorelines instead of rough catalog shapes).

  1. Copies the public production catalog (GET /known: names, positions, USGS
     links) to data/dev/lake_catalog.json (git-ignored; never used on Render).
  2. Imports the USGS water index for the chosen states from USGS (same import
     production ran) into the local database.
  3. Fetches and caches official shorelines for linked catalog lakes in those states.

Refuses to run against Postgres. Public data only; no user data is copied.

  cd apps/api && DATABASE_URL= .venv/bin/python -m scripts.sync_dev_lakes --states GA
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import urllib.request

PROD = "https://bassclarity.onrender.com"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--states", default="GA", help="comma-separated state codes, e.g. GA,SC")
    ap.add_argument("--base", default=PROD)
    a = ap.parse_args()
    if (os.getenv("DATABASE_URL") or "").startswith("postgres"):
        sys.exit("Refusing to run: DATABASE_URL points at Postgres. This script is for local development only.")
    sys.path.insert(0, ROOT)
    states = [s.strip().upper() for s in a.states.split(",") if s.strip()]

    with urllib.request.urlopen(f"{a.base}/known", timeout=120) as r:
        catalog = json.load(r)["lakes"]
    os.makedirs(os.path.join(ROOT, "data", "dev"), exist_ok=True)
    with open(os.path.join(ROOT, "data", "dev", "lake_catalog.json"), "w") as f:
        json.dump(catalog, f)
    linked = [l for l in catalog if l.get("usgs_gnis_id") and (l.get("state") or "").upper() in states]
    print(f"catalog: {len(catalog)} lakes ({sum(1 for l in catalog if l.get('usgs_gnis_id'))} linked to USGS); "
          f"{len(linked)} linked in {','.join(states)}")

    from app.services import water_index
    from app.services.official_water import cached_pieces, ensure_pieces

    async def run() -> None:
        for st in states:
            print(f"importing USGS water index for {st} (a few minutes)…")
            res = await water_index.import_state(st)
            print(f"  {st}: {res}")
        ok = 0
        for l in linked:
            g = str(l["usgs_gnis_id"])
            if cached_pieces(g) or await ensure_pieces(g):
                ok += 1
        print(f"shorelines cached: {ok}/{len(linked)}")

    asyncio.run(run())
    print("done: restart the local API to load the synced catalog")


if __name__ == "__main__":
    main()
