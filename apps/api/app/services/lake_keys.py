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

    # -- from a position (rows whose lake fields don't resolve)
    BANK_KM = 0.3

    def for_position(self, lat: Optional[float], lng: Optional[float]) -> Optional[str]:
        """The catalog lake whose traced outline holds the point, else the nearest
        outline within 300 m (bank anglers). Lakes without an outline never match:
        a center point can't say where a lake ends."""
        if lat is None or lng is None:
            return None
        from app.services.custom_lakes import CustomLakeStore as C
        lat, lng = float(lat), float(lng)
        best, best_km = None, self.BANK_KM
        for lake in self.catalog:
            poly = C._polygon(lake.get("anchors"))
            if not poly:
                continue
            b = lake.get("bbox")
            if b and not (b[1] - 0.01 <= lat <= b[3] + 0.01 and b[0] - 0.01 <= lng <= b[2] + 0.01):
                continue
            if C._point_in_polygon(lat, lng, poly):
                return self.for_catalog(lake)
            d = C._distance_to_polygon_km(lat, lng, poly)
            if d <= best_km:
                best, best_km = lake, d
        return self.for_catalog(best) if best else None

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


def is_key(value: Optional[str]) -> bool:
    return bool(value) and ":" in value and value.split(":", 1)[0] in PREFIXES and len(value) <= 200


def plan_lake_key(email: str, provided: Optional[str], location_name: Optional[str],
                  lat: Optional[float], lng: Optional[float]) -> Optional[str]:
    """Key for a plan's water: the app's key when it sends one, else the catalog
    lake of that name (ties by position), else the angler's custom lake there."""
    if is_key(provided):
        return provided
    try:
        key = current().for_catalog_name(location_name, lat, lng)
        if key or lat is None or lng is None:
            return key
        from app.services.custom_lakes import CustomLakeStore
        custom = CustomLakeStore().find_by_proximity(email, float(lat), float(lng), 1.0)
        return f"custom:{custom.id}" if custom else None
    except Exception as e:
        print(f"[LakeKeys] plan key skipped: {e}")
        return None


# ------------------------------------------------------------- backfill
def backfill_keys(emails: Iterable[str], dry_run: bool = True) -> Dict[str, Any]:
    """Key every table that references water: catches, favorites, sessions,
    waypoints, plan history. Unkeyable rows are counted, never guessed."""
    from app.services.fishing_sessions import SessionStore, session_lake_key
    from app.services.plan_history import plan_history_store
    from app.services.user_lakes import UserLakeStore
    from app.services.waypoints import WaypointStore

    emails = list(emails)
    keys = current()
    out: Dict[str, Any] = {"dry_run": dry_run, "catches": backfill_catch_keys(emails, dry_run)}

    def tally(name: str, items, compute, write):
        t = {"rows": 0, "set": 0, "unchanged": 0, "unkeyed": 0}
        for item in items:
            t["rows"] += 1
            key = compute(item)
            if not key:
                t["unkeyed"] += 1
            elif key == item.get("lake_key"):
                t["unchanged"] += 1
            else:
                t["set"] += 1
                if not dry_run:
                    write(item, key)
        out[name] = t

    fav, ses, wps = UserLakeStore(), SessionStore(), WaypointStore()
    tally("favorites",
          [{"email": e, "lake_id": f.lake_id, "lake_type": f.lake_type, "lake_key": f.lake_key}
           for e in emails for f in fav.list_by_user(e)],
          lambda r: keys.for_row(r["lake_type"], r["lake_id"]),
          lambda r, k: fav.set_key(r["email"], r["lake_id"], r["lake_type"], k))
    tally("sessions", [r for e in emails for r in ses.rows_for_keying(e)],
          session_lake_key, lambda r, k: ses.set_key(r["id"], k))
    tally("waypoints", [r for e in emails for r in wps.rows_for_keying(e)],
          lambda r: keys.for_row(r["lake_type"], r["lake_id"], r["lake_name"], r["lat"], r["lng"]),
          lambda r, k: wps.set_key(r["id"], k))
    tally("plans", [r for e in emails for r in plan_history_store.rows_for_keying(e)],
          lambda r: keys.for_catalog_name(r["lake_name"]), lambda r, k: plan_history_store.set_key(r["id"], k))
    return out


def backfill_catch_keys(emails: Iterable[str], dry_run: bool = True) -> Dict[str, Any]:
    """Set lake_key on existing catches from their lake fields, else from the
    catch's position inside a traced outline (reported under by_position). Rows
    that still can't be keyed are counted, not guessed."""
    from app.services.catches import CatchStore

    from app.services.custom_lakes import CustomLakeStore

    store = CatchStore()
    customs = CustomLakeStore()
    keys = current()
    users: List[Dict[str, Any]] = []
    totals = {"catches": 0, "set": 0, "unchanged": 0, "unkeyed": 0}
    for email in emails:
        catches = store.list_by_user(email, limit=10_000)
        if not catches:
            continue
        u = {"email": email, "catches": len(catches), "set": 0, "unchanged": 0, "unkeyed": 0,
             "unkeyed_lakes": {}, "by_position": {}}
        for c in catches:
            key = keys.for_row(c.lake_type, c.lake_id, c.lake_name, c.lat, c.lng)
            if not key and c.lat is not None and c.lng is not None:
                # Lake fields don't resolve ("Hard labor creek", unresolved water): the
                # catch's own position inside one of this angler's outlined lakes or a
                # traced catalog lake decides. Never a guess from a center point.
                custom = customs.find_by_proximity(email, float(c.lat), float(c.lng), 0.0)
                key = f"custom:{custom.id}" if custom else keys.for_position(c.lat, c.lng)
                if key:
                    label = f"{c.lake_name or '(no lake)'} -> {key}"
                    u["by_position"][label] = u["by_position"].get(label, 0) + 1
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
