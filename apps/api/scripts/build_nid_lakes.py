"""Build data/nid_lakes.json: lake names from the USACE National Inventory of Dams.

USGS names lakes through GNIS, and GNIS misses many reservoirs: newer ones (Lake
Juliette, Big Lazer Creek PFA Lake) and some big ones whose NHD polygon carries no
name (Ross Barnett Reservoir, 33,000 acres) or the wrong one (Lake Fork, TX, is
labelled "Case Lake"). The NID lists every regulated dam with its reservoir name
(often in "Other Names"), surface area and the dam's position, and is U.S. public
domain. water_index.import_state uses this file to name the NHD polygon at each dam.

Run (≈70 MB download, a minute or two):
    curl -o /tmp/nid.csv https://nid.sec.usace.army.mil/api/nation/csv
    python -m scripts.build_nid_lakes /tmp/nid.csv
"""

from __future__ import annotations

import csv
import json
import os
import re
import sys
from typing import List, Optional, Tuple

MIN_ACRES = 50.0
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "nid_lakes.json")

STATE_CODES = {
    "Alabama": "AL", "Arizona": "AZ", "Arkansas": "AR", "California": "CA", "Colorado": "CO",
    "Connecticut": "CT", "Delaware": "DE", "Florida": "FL", "Georgia": "GA", "Idaho": "ID",
    "Illinois": "IL", "Indiana": "IN", "Iowa": "IA", "Kansas": "KS", "Kentucky": "KY",
    "Louisiana": "LA", "Maine": "ME", "Maryland": "MD", "Massachusetts": "MA", "Michigan": "MI",
    "Minnesota": "MN", "Mississippi": "MS", "Missouri": "MO", "Montana": "MT", "Nebraska": "NE",
    "Nevada": "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
    "North Carolina": "NC", "North Dakota": "ND", "Ohio": "OH", "Oklahoma": "OK", "Oregon": "OR",
    "Pennsylvania": "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD",
    "Tennessee": "TN", "Texas": "TX", "Utah": "UT", "Vermont": "VT", "Virginia": "VA",
    "Washington": "WA", "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY",
}

WATER = re.compile(r"\b(lake|lakes|reservoir|pond)\b", re.I)
# Industrial or structural water, not a fishing lake
NOT_A_LAKE = re.compile(r"\b(saddle|dike|intake|spillway|auxiliary|tailings?|ash|sediment|settling|cooling|"
                        r"storage pond|tails|waste\w*|effluent|industrial|packaging|sewage|lagoon|detention|retention|slurry|gypsum|clarifier|"
                        r"evaporation|leachate|stormwater|basin|site|structure|watershed|ws|scs|frs|mrs|wsr)\b", re.I)
TRAILING = re.compile(r"\s+(dam|dike|levee|embankment|structure)(\s+(no\.?|number|#)?\s*\w+)?\s*$", re.I)
# "Dam (East)", "Dam (#1)": which dam, not part of the lake's name. ("Turtle Lake (Upper)"
# can be a different lake from Turtle Lake, so a note on the lake itself stays.)
DAM_NOTE = re.compile(r"\s+(dam|dike)\s*\((east|west|north|south|upper|lower|main|middle|#?\s*\d+\w?)\)\s*$", re.I)
SMALL_WORDS = {"of", "the", "and", "at", "on", "in"}


def _title(s: str) -> str:
    if s != s.upper() and s != s.lower():
        return s
    words = s.lower().split()
    return " ".join(w if (i and w in SMALL_WORDS) else w[:1].upper() + w[1:] for i, w in enumerate(words))


def clean(name: str) -> Optional[str]:
    """'Lake Juliette Dam' -> 'Lake Juliette'; 'Toledo Bend (Res)' -> 'Toledo Bend Reservoir';
    'Clark Hill Dam & Lake' -> 'Clark Hill Lake'. None unless it names a lake."""
    s = " ".join((name or "").split())
    if not s:
        return None
    s = re.sub(r"\(\s*res\.?\s*\)", "Reservoir", s, flags=re.I)
    s = re.sub(r"\bres\.?$", "Reservoir", s, flags=re.I)
    s = re.sub(r"\bdam\s*(&|and)\s*(lake|reservoir)\b", r"\2", s, flags=re.I)
    s = re.sub(r"\block\s+and\s+dam\b", "", s, flags=re.I)
    # "Conway Rose Dam, Lake Wackena": several names in one field; take the first lake
    parts = [p.strip() for p in re.split(r"\bdam\s*,", s, flags=re.I)]
    if len(parts) > 1:
        s = next((p for p in parts if WATER.search(p)), parts[0])
    prev = None
    while prev != s:
        prev, s = s, TRAILING.sub("", DAM_NOTE.sub("", s)).strip(" ,-&")
    s = _title(s.strip())
    if not s or not WATER.search(s) or NOT_A_LAKE.search(s):
        return None
    return s


def names_for(dam: str, other: str, former: str) -> Tuple[Optional[str], List[str]]:
    """Primary lake name and alternates. 'Other Names' usually holds the reservoir's
    name ('Kentucky Lake'), so it wins over the dam name."""
    split = lambda v: [p for p in re.split(r"[;|]", v or "") if p.strip()]
    ordered = [clean(x) for x in split(other) + [dam] + split(former)]
    seen, out = set(), []
    for n in ordered:
        if n and n.lower() not in seen:
            seen.add(n.lower())
            out.append(n)
    return (out[0], out[1:]) if out else (None, [])


def build(csv_path: str) -> List[dict]:
    with open(csv_path, encoding="utf-8-sig") as f:
        first = f.readline()
        if not first.startswith("Data Last Updated"):
            f.seek(0)
        lakes = []
        for r in csv.DictReader(f):
            st = STATE_CODES.get(r.get("State") or "")
            try:
                acres = float(r.get("Surface Area (Acres)") or 0)
                lat, lng = float(r["Latitude"]), float(r["Longitude"])
            except (TypeError, ValueError):
                continue
            if not st or acres < MIN_ACRES or not lat or not lng:
                continue
            name, alts = names_for(r.get("Dam Name", ""), r.get("Other Names", ""), r.get("Former Names", ""))
            if not name:
                continue
            lakes.append({"nid": r["NID ID"], "name": name, "alts": alts, "state": st,
                          "county": (r.get("County") or "").title() or None,
                          "lat": round(lat, 5), "lng": round(lng, 5), "acres": round(acres)})
    lakes.sort(key=lambda l: (l["state"], -l["acres"], l["nid"]))
    return lakes


def main() -> None:
    lakes = build(sys.argv[1])
    with open(OUT, "w") as f:
        json.dump({"source": "USACE National Inventory of Dams (public domain), https://nid.sec.usace.army.mil",
                   "min_acres": MIN_ACRES, "lakes": lakes}, f, separators=(",", ":"))
    print(f"{len(lakes)} named lakes -> {OUT} ({os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
