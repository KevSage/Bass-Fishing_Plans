# apps/api/app/services/trips.py
"""
Trips: a fishing outing on one body of water, built from what's recorded.

  - A Finder session is a trip (explicit start/end, recorded time, distance).
    Catches logged in it carry its session_id.
  - Catches outside a session are grouped by water (lake_key; name, then rough
    position as fallbacks) and time: a gap of more than GAP_HOURS starts a new
    trip, so an outing that runs past midnight stays one trip, and two lakes on
    the same day are two trips.

What a trip never claims:
  - No track between catches unless a session recorded one (no invented paths).
  - No effort from catch times: the first and last catch are not when fishing
    started and stopped. recorded_s / distance_m exist only for sessions.

Trip ids are derived ("s_<session>" or "t_<hash of the first catch>") and are
stable while the trip's first catch doesn't change.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import date as Date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

GAP_HOURS = 6.0
TOP_N = 5


# ---------------------------------------------------------------- helpers
def _num(v) -> Optional[float]:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f > 0 else None


def catch_local_dt(c: Dict[str, Any]) -> Tuple[datetime, bool]:
    """(local wall-clock datetime, has_time). No time -> noon, flagged."""
    d = Date.fromisoformat(str(c["date"])[:10])
    t = (c.get("time") or "")[:5]
    if t and ":" in t:
        hh, mm = (int(x) for x in t.split(":"))
        return datetime(d.year, d.month, d.day, hh, mm), True
    return datetime(d.year, d.month, d.day, 12, 0), False


def water_key(c: Dict[str, Any]) -> str:
    if c.get("lake_key"):
        return c["lake_key"]
    name = (c.get("lake_name") or "").strip().lower()
    if name and name != "unknown water":
        return f"name:{name}"
    try:
        return f"near:{round(float(c['lat']) / 0.05)}:{round(float(c['lng']) / 0.05)}"  # ~5 km cells
    except (KeyError, TypeError, ValueError):
        return "unknown"


def _top(catches: List[Dict[str, Any]], field: str, n: int = TOP_N) -> List[Dict[str, Any]]:
    scored = [(v, c) for c in catches if (v := _num(c.get(field))) is not None]
    scored.sort(key=lambda vc: -vc[0])
    return [{"catch_id": c["id"], field: v, "photo_url": c.get("photo_url"), "lure": c.get("lure")}
            for v, c in scored[:n]]


def summarize(catches: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Catch facts for a trip. Totals cover weighed fish only, and say how many."""
    weighed = [w for c in catches if (w := _num(c.get("weight"))) is not None]
    by_weight = _top(catches, "weight")
    by_length = _top(catches, "length")
    lures = Counter((c.get("lure") or "").strip().lower() for c in catches if (c.get("lure") or "").strip())
    cover = next((c.get("photo_url") for c in sorted(
        catches, key=lambda c: -(_num(c.get("weight")) or 0)) if c.get("photo_url")), None)
    species = Counter((c.get("species") or "largemouth").lower() for c in catches)
    return {
        "catch_count": len(catches),
        "weighed_count": len(weighed),
        "total_weight_lb": round(sum(weighed), 2) if weighed else None,
        "best5_weight_lb": round(sum(x["weight"] for x in by_weight), 2) if by_weight else None,
        "biggest": by_weight[0] if by_weight else None,
        "longest": by_length[0] if by_length else None,
        "top_by_weight": by_weight,
        "top_by_length": by_length,
        "lures": [{"lure": l, "catches": n} for l, n in lures.most_common(3)],
        "species": dict(species),
        "cover_photo_url": cover,
        "catch_ids": [c["id"] for c in catches],
    }


def _iso_local(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M")


def _session_local_start(s: Dict[str, Any], catches: List[Dict[str, Any]]) -> Optional[datetime]:
    """Session start in local wall-clock time (sessions store UTC)."""
    try:
        start = datetime.fromisoformat(str(s["started_at"]).replace("Z", "+00:00"))
    except (KeyError, TypeError, ValueError):
        return None
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    pt = None
    track = s.get("track")
    if isinstance(track, list) and track:
        mid = track[len(track) // 2]
        if isinstance(mid, dict) and mid.get("lat") is not None:
            pt = (float(mid["lat"]), float(mid["lng"]))
    if pt is None:
        placed = [c for c in catches if c.get("lat") is not None and c.get("lng") is not None]
        if placed:
            pt = (float(placed[0]["lat"]), float(placed[0]["lng"]))
    if pt is None:
        return start.replace(tzinfo=None)
    from zoneinfo import ZoneInfo
    from app.services.catch_dates import zone_for
    return start.astimezone(ZoneInfo(zone_for(None, pt[0], pt[1])[0])).replace(tzinfo=None)


# ---------------------------------------------------------------- build
def build_trips(catches: Iterable[Dict[str, Any]], sessions: Iterable[Dict[str, Any]] = ()) -> List[Dict[str, Any]]:
    """All trips, newest first."""
    catches = [c for c in catches if c.get("date")]
    sessions = {s["id"]: s for s in sessions if s.get("id")}
    in_session: Dict[str, List[Dict[str, Any]]] = {}
    loose: List[Dict[str, Any]] = []
    for c in catches:
        sid = c.get("session_id")
        (in_session.setdefault(sid, []) if sid in sessions else loose).append(c)

    trips: List[Dict[str, Any]] = []

    # 1) Sessions (including ones with no catches: a skunk is a real outing the angler recorded)
    for sid, s in sessions.items():
        cs = sorted(in_session.get(sid, []), key=lambda c: catch_local_dt(c)[0])
        start = _session_local_start(s, cs) or (catch_local_dt(cs[0])[0] if cs else None)
        if start is None:
            continue
        names = Counter(c.get("lake_name") for c in cs if c.get("lake_name"))
        trips.append({
            "id": f"s_{sid}",
            "kind": "session",
            "session_id": sid,
            "lake_key": s.get("lake_key") or (cs[0].get("lake_key") if cs else None),
            "lake_name": s.get("lake_name") or (names.most_common(1)[0][0] if names else None),
            "date": start.date().isoformat(),
            "start_local": _iso_local(start),
            "first_catch_local": _iso_local(catch_local_dt(cs[0])[0]) if cs else None,
            "last_catch_local": _iso_local(catch_local_dt(cs[-1])[0]) if cs else None,
            "recorded_s": s.get("recorded_s"),
            "elapsed_s": s.get("elapsed_s"),
            "distance_m": s.get("distance_m"),
            "status": s.get("status"),
            **summarize(cs),
        })

    # 2) Loose catches: per water, split on gaps > GAP_HOURS
    by_water: Dict[str, List[Dict[str, Any]]] = {}
    for c in loose:
        by_water.setdefault(water_key(c), []).append(c)
    for wkey, cs in by_water.items():
        timed = sorted((c for c in cs if catch_local_dt(c)[1]), key=lambda c: catch_local_dt(c)[0])
        untimed = [c for c in cs if not catch_local_dt(c)[1]]
        groups: List[List[Dict[str, Any]]] = []
        for c in timed:
            if groups and catch_local_dt(c)[0] - catch_local_dt(groups[-1][-1])[0] <= timedelta(hours=GAP_HOURS):
                groups[-1].append(c)
            else:
                groups.append([c])
        for c in untimed:  # no time: join that day's trip on this water, else its own
            day = str(c["date"])[:10]
            home = next((g for g in groups if str(g[0]["date"])[:10] == day), None)
            if home is not None:
                home.append(c)
            else:
                groups.append([c])
        for g in groups:
            g.sort(key=lambda c: catch_local_dt(c)[0])
            first = g[0]
            names = Counter(c.get("lake_name") for c in g if c.get("lake_name"))
            first_dt, first_timed = catch_local_dt(first)
            last_dt, last_timed = catch_local_dt(g[-1])
            trips.append({
                "id": "t_" + hashlib.sha1(f"{wkey}|{first['id']}".encode()).hexdigest()[:12],
                "kind": "inferred",
                "session_id": None,
                "lake_key": first.get("lake_key"),
                "lake_name": names.most_common(1)[0][0] if names else None,
                "date": first_dt.date().isoformat(),
                "start_local": None,
                "first_catch_local": _iso_local(first_dt) if first_timed else None,
                "last_catch_local": _iso_local(last_dt) if last_timed else None,
                "recorded_s": None,
                "elapsed_s": None,
                "distance_m": None,
                "status": None,
                **summarize(g),
            })

    def sort_key(t):
        return t["first_catch_local"] or t["start_local"] or (t["date"] + "T12:00")
    trips.sort(key=sort_key, reverse=True)
    return trips


def best_days(trips: List[Dict[str, Any]], n: int = 5) -> Dict[str, List[Dict[str, Any]]]:
    """Top trips by catches logged and by total weighed (weighed fish only)."""
    def card(t):
        return {k: t[k] for k in ("id", "date", "lake_name", "lake_key", "catch_count", "weighed_count",
                                  "total_weight_lb", "cover_photo_url")}
    most = sorted((t for t in trips if t["catch_count"]), key=lambda t: (-t["catch_count"], t["date"]))[:n]
    heavy = sorted((t for t in trips if t["total_weight_lb"]), key=lambda t: (-t["total_weight_lb"], t["date"]))[:n]
    return {"most_catches": [card(t) for t in most], "total_weighed": [card(t) for t in heavy]}


# ---------------------------------------------------------------- store glue
def trips_for(email: str) -> List[Dict[str, Any]]:
    from dataclasses import asdict
    from app.services.catches import CatchStore
    from app.services.fishing_sessions import SessionStore

    catches = [asdict(c) for c in CatchStore().list_by_user(email, limit=100_000)]
    try:
        sessions = SessionStore().list(email, limit=10_000, include_track=True)
    except Exception as e:
        print(f"[Trips] sessions unavailable: {e}")
        sessions = []
    return build_trips(catches, sessions)
