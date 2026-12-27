# apps/api/app/services/lake_keys.py
"""
One stable key per body of water, across catches, favorites, sessions,
waypoints and plans.

Before this, catalog lakes had no id: rows stored the lake NAME (six names
appear twice in the catalog, e.g. Lake Marion SC and FL), sessions stored an
NHD polygon id or a GNIS id under lake_type 'usgs', and custom lakes had their
own ids. Nothing could say "these rows are the same water".

Key formats (strings, safe to store and compare):

  cat:<catalog_id>     a catalog lake (lakes.json / lake_catalog). catalog_id is
                       a permanent slug, "<name>-<state>", with "-<city>" added
                       only for a later duplicate. Never re-derived from GNIS,
                       so linking a lake to USGS later can't change its key.
  custom:<id>          an angler's own lake (user_custom_lakes.id)
  gnis:<gnis_id>       a named public lake from the USGS water index that is not
                       in the catalog
  nhd:<permanent_id>   an unnamed official waterbody (NHD polygon)

Canonical: a GNIS/NHD id that belongs to a catalog lake (usgs_gnis_id link)
becomes that lake's cat: key, so the same water never has two keys.

This is additive: the existing lake_type / lake_id / lake_name columns are
untouched (older app builds still send and read them); lake_key is computed on
the server from them.
"""

from __future__ import annotations

import math
import re
import unicodedata
from typing import Any, Dict, Iterable, List, Optional

PREFIXES = ("cat", "custom", "gnis", "nhd")


def slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def ensure_catalog_ids(lakes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Give every catalog lake a permanent `catalog_id` (in place). Lakes that
    already have one keep it; the first lake with a given name+state gets the
    plain slug, later duplicates get the city appended (then a number)."""
    taken = {l["catalog_id"] for l in lakes if l.get("catalog_id")}
    for lake in lakes:
        if lake.get("catalog_id"):
            continue
        base = "-".join(p for p in (slug(lake.get("name", "")), slug(lake.get("state") or "")) if p) or "lake"
        cid = base
        if cid in taken:
            city = slug(lake.get("city") or "")
            cid = f"{base}-{city}" if city else base
            n = 2
            while cid in taken:
                cid = f"{base}-{n}"
                n += 1
        lake["catalog_id"] = cid
        taken.add(cid)
    return lakes


def _norm(name: Optional[str]) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def _point(lake: Dict[str, Any]):
    lat = lake.get("lat", lake.get("latitude"))
    lng = lake.get("lng", lake.get("lon", lake.get("longitude")))
    return (float(lat), float(lng)) if lat is not None and lng is not None else None


def _km(a, b) -> float:
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


class LakeKeys:
    """Key lookups over one snapshot of the catalog (+ optional water index rows)."""

    def __init__(self, catalog: Iterable[Dict[str, Any]], water_rows: Optional[Iterable[Dict[str, Any]]] = None):
        self.catalog = ensure_catalog_ids(list(catalog))
        self.by_cid = {l["catalog_id"]: l for l in self.catalog}
        self.by_name: Dict[str, List[Dict[str, Any]]] = {}
        self.by_gnis: Dict[str, Dict[str, Any]] = {}
        for l in self.catalog:
            self.by_name.setdefault(_norm(l.get("name")), []).append(l)
            if l.get("usgs_gnis_id"):
                self.by_gnis[str(l["usgs_gnis_id"])] = l
        self.nhd_to_gnis: Dict[str, str] = {}
        self.gnis_known = set()
        for r in water_rows or ():
            g = str(r.get("gnis_id") or "")
            if not g:
                continue
            self.gnis_known.add(g)
            for n in r.get("nhd_ids") or []:
                self.nhd_to_gnis[str(n)] = g

    # -- single sources
    def for_catalog(self, lake: Dict[str, Any]) -> Optional[str]:
        cid = lake.get("catalog_id")
        return f"cat:{cid}" if cid else None

    def for_gnis(self, gnis_id: str) -> str:
        g = str(gnis_id)
        lake = self.by_gnis.get(g)
        return self.for_catalog(lake) if lake else f"gnis:{g}"

    def for_nhd(self, nhd_id: str) -> str:
        n = str(nhd_id)
        g = self.nhd_to_gnis.get(n)
        return self.for_gnis(g) if g else f"nhd:{n}"

    def for_catalog_name(self, name: Optional[str], lat: Optional[float] = None,
                         lng: Optional[float] = None) -> Optional[str]:
        """Legacy rows stored the catalog lake's NAME. Duplicate names resolve by
        distance when the row has a position; otherwise they stay unkeyed."""
        hits = self.by_name.get(_norm(name)) or []
        if len(hits) == 1:
            return self.for_catalog(hits[0])
        if len(hits) > 1 and lat is not None and lng is not None:
            here = (float(lat), float(lng))
            pts = [(l, _point(l)) for l in hits]
            pts = [(l, p) for l, p in pts if p]
            if pts:
                return self.for_catalog(min(pts, key=lambda lp: _km(here, lp[1]))[0])
        return None

    # -- from existing row fields
    def for_row(self, lake_type: Optional[str], lake_id: Optional[str], lake_name: Optional[str] = None,
                lat: Optional[float] = None, lng: Optional[float] = None) -> Optional[str]:
        """Key for a row's (lake_type, lake_id, lake_name, position), or None.

        known   lake_id is a catalog_id (newer) or the lake name (legacy)
        custom  lake_id is the custom lake id
        usgs    lake_id is a GNIS id (depth-mapped lakes) or an NHD polygon id
        other   unresolved / unidentified -> None"""
        lt = (lake_type or "").lower()
        lid = (str(lake_id).strip() if lake_id is not None else "") or None
        if lid and ":" in lid and lid.split(":", 1)[0] in PREFIXES:
            return lid  # already a key
        if lt == "custom":
            return f"custom:{lid}" if lid else None
        if lt == "known":
            if lid and lid in self.by_cid:
                return f"cat:{lid}"
            return self.for_catalog_name(lid or lake_name, lat, lng) or (
                self.for_catalog_name(lake_name, lat, lng) if lake_name and lake_name != lid else None)
        if lt == "usgs" and lid:
            if lid in self.by_gnis or lid in self.gnis_known:
                return self.for_gnis(lid)
            return self.for_nhd(lid)
        return None


# ------------------------------------------------------------- live snapshot
_cache: Dict[str, Any] = {"version": None, "keys": None}


def current() -> LakeKeys:
    """LakeKeys for the live catalog (rebuilt when the catalog version changes)."""
    from app.routes.lakes import get_known_lakes, get_lakes_version
    version = get_lakes_version()
    if _cache["keys"] is None or _cache["version"] != version:
        try:
            from app.services import water_index
            rows = water_index._rows()
        except Exception:
            rows = []
        _cache.update(version=version, keys=LakeKeys(get_known_lakes(), rows))
    return _cache["keys"]


def key_for_row(lake_type, lake_id, lake_name=None, lat=None, lng=None) -> Optional[str]:
    """Best-effort: never raises (a missing key is fine; a crash on save is not)."""
    try:
        return current().for_row(lake_type, lake_id, lake_name, lat, lng)
    except Exception as e:
        print(f"[LakeKeys] key skipped: {e}")
        return None


# ------------------------------------------------------------- backfill
def backfill_catch_keys(emails: Iterable[str], dry_run: bool = True) -> Dict[str, Any]:
    """Set lake_key on existing catches from their lake fields. Rows that can't be
    keyed (unresolved water, or a duplicated catalog name with no position) are
    counted, not guessed."""
    from app.services.catches import CatchStore

    store = CatchStore()
    keys = current()
    users: List[Dict[str, Any]] = []
    totals = {"catches": 0, "set": 0, "unchanged": 0, "unkeyed": 0}
    for email in emails:
        catches = store.list_by_user(email, limit=10_000)
        if not catches:
            continue
        u = {"email": email, "catches": len(catches), "set": 0, "unchanged": 0, "unkeyed": 0, "unkeyed_lakes": {}}
        for c in catches:
            key = keys.for_row(c.lake_type, c.lake_id, c.lake_name, c.lat, c.lng)
            if not key:
                u["unkeyed"] += 1
                name = c.lake_name or "(no lake)"
                u["unkeyed_lakes"][name] = u["unkeyed_lakes"].get(name, 0) + 1
            elif key == c.lake_key:
                u["unchanged"] += 1
            else:
                u["set"] += 1
                if not dry_run:
                    store.update(c.id, email, lake_key=key)
        for k in totals:
            totals[k] += u[k]
        users.append(u)
    return {"dry_run": dry_run, **totals, "users": users}
