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


# ---------------------------------------------------------------- recap extras (Dec 31 2026, ChatGPT recap boards 02–03, 18)
# A session recap draws the recorded route in segments (never bridging a pause or a long GPS gap),
# shows each weather snapshot with its own time, lists the plans opened during the trip, and sorts
# the trip's catches by the plan open before each one: primary, pivot, a different known lure, or
# unknown. Catches before any plan was opened stay in the recap but out of the comparison. Plans
# are stored once when generated and never edited, so the plan opened is the plan compared.

SEGMENT_GAP_S = 120
MAX_ROUTE_POINTS = 500


def _norm_lure(name: Any) -> str:
    """'Drop Shot Rig', 'dropshot', 'drop_shot' -> 'dropshot': letters and digits only, no trailing 'rig'."""
    import re
    s = re.sub(r"[^a-z0-9]", "", str(name or "").lower().split(" (")[0])
    return s[:-3] if s.endswith("rig") and len(s) > 3 else s


def _to_utc(v: Any) -> Optional[datetime]:
    try:
        if isinstance(v, (int, float)):
            return datetime.fromtimestamp(v / 1000 if v > 1e12 else v, tz=timezone.utc)
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError, OSError):
        return None


def _zone(session: Dict[str, Any], catches: List[Dict[str, Any]]):
    """The trip's local time zone (from the track's middle, else a located catch); None when unknown."""
    from zoneinfo import ZoneInfo
    from app.services.catch_dates import zone_for
    pt = None
    track = session.get("track")
    if isinstance(track, list) and track:
        mid = track[len(track) // 2]
        if isinstance(mid, dict) and mid.get("lat") is not None:
            pt = (float(mid["lat"]), float(mid["lng"]))
    if pt is None:
        placed = [c for c in catches if c.get("lat") is not None and c.get("lng") is not None]
        if placed:
            pt = (float(placed[0]["lat"]), float(placed[0]["lng"]))
    if pt is None:
        return None
    try:
        return ZoneInfo(zone_for(None, pt[0], pt[1])[0])
    except Exception:
        return None


def _local(v: Any, zone) -> Optional[datetime]:
    u = _to_utc(v)
    if u is None:
        return None
    return (u.astimezone(zone) if zone else u).replace(tzinfo=None)


def route_segments(track: Any, events: List[Dict[str, Any]]) -> List[List[Dict[str, float]]]:
    """The recorded route split at pauses and GPS gaps longer than SEGMENT_GAP_S, thinned to fit."""
    pts = [p for p in (track or []) if isinstance(p, dict) and p.get("lat") is not None and p.get("lng") is not None]
    if not pts:
        return []
    pauses: List[Tuple[float, float]] = []
    start = None
    for e in events:
        t = _to_utc(e.get("ts"))
        if t is None:
            continue
        if e.get("type") == "pause":
            start = t.timestamp()
        elif e.get("type") == "resume" and start is not None:
            pauses.append((start, t.timestamp()))
            start = None
    segs: List[List[Dict[str, Any]]] = []
    prev_t = None
    for p in pts:
        t = _to_utc(p.get("ts"))
        ts = t.timestamp() if t else None
        breaks = (prev_t is not None and ts is not None and
                  (ts - prev_t > SEGMENT_GAP_S or any(prev_t <= a < ts for a, _ in pauses)))
        if not segs or breaks:
            segs.append([])
        segs[-1].append(p)
        if ts is not None:
            prev_t = ts
    total = sum(len(s) for s in segs)
    step = max(1, -(-total // MAX_ROUTE_POINTS))
    out = []
    for s in segs:
        kept = s[::step] + ([s[-1]] if (len(s) - 1) % step else [])
        if len(kept) >= 2:
            out.append([{"lat": float(p["lat"]), "lng": float(p["lng"])} for p in kept])
    return out


def _plan_lures(email: str, plan_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    """plan_history id -> {token, primary, pivot} for the owner's plans (None when it can't be found)."""
    if not plan_ids:
        return {}
    from app.services.plan_history import plan_history_store
    from app.services.plan_links import PlanLinkStore
    wanted = set(plan_ids)
    rows = [r for r in plan_history_store.get_user_plans(email, limit=200, include_deleted=True) if str(r.get("id")) in wanted]
    links = PlanLinkStore()
    out: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        token = r.get("plan_link_id")
        plan = None
        try:
            data = links.get_plan(token) if token else None
            plan = (data or {}).get("plan") if isinstance(data, dict) else None
        except Exception as e:
            print(f"[Trips] plan {token} unavailable: {e}")
        out[str(r["id"])] = {
            "token": token, "lake_name": r.get("lake_name"), "generation_date": str(r.get("generation_date") or ""),
            "primary": ((plan or {}).get("primary") or {}).get("base_lure"),
            "pivot": ((plan or {}).get("secondary") or {}).get("base_lure"),
        }
    return out


def classify_catches(catches: List[Dict[str, Any]], opens: List[Dict[str, Any]]) -> Dict[str, str]:
    """catch id -> primary | pivot | other | unknown | before | no_plan_snapshot, by the most recent
    plan opened before the catch (local times). Each catch counts once."""
    opens = sorted((o for o in opens if o.get("at_local")), key=lambda o: (o["at_local"], o.get("event_id") or ""))
    out: Dict[str, str] = {}
    for c in catches:
        at, timed = catch_local_dt(c)
        prior = [o for o in opens if timed and o["at_local"] <= _iso_local(at)]
        if not prior:
            out[c["id"]] = "before"
            continue
        o = prior[-1]
        if not o.get("primary") and not o.get("pivot"):
            out[c["id"]] = "no_plan_snapshot"
            continue
        lure = _norm_lure(c.get("lure"))
        if not lure:
            out[c["id"]] = "unknown"
        elif lure == _norm_lure(o.get("primary")):
            out[c["id"]] = "primary"
        elif lure == _norm_lure(o.get("pivot")):
            out[c["id"]] = "pivot"
        else:
            out[c["id"]] = "other"
    return out


def recap_extras(email: str, trip: Dict[str, Any], catches: List[Dict[str, Any]], session: Optional[Dict[str, Any]],
                 events: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Route segments, pauses, timed weather snapshots, plans opened and plan accounting for a session."""
    if not session:
        return {"segments": [], "pauses": 0, "conditions": [], "plan_opens": [], "plan_use": None}
    zone = _zone(session, catches)
    snaps = []
    for e in events:
        if e.get("type") != "env_snapshot":
            continue
        p = dict(e.get("payload") or {})
        p.pop("lat", None); p.pop("lng", None)
        src = p.get("water_temp_source") or {}
        if not (isinstance(src, dict) and src.get("type") == "usgs"):
            p["water_temp_f"] = None            # catches and recaps show measured water only
        lt = _local(e.get("ts"), zone)
        snaps.append({**p, "at_local": _iso_local(lt) if lt else None})
    raw_opens = [e for e in events if e.get("type") == "plan_open" and (e.get("payload") or {}).get("plan_id")]
    lures = _plan_lures(email, [str(e["payload"]["plan_id"]) for e in raw_opens])
    opens = []
    for e in raw_opens:
        pid = str(e["payload"]["plan_id"])
        lt = _local(e.get("ts"), zone)
        info = lures.get(pid) or {}
        opens.append({"event_id": e.get("id"), "plan_id": pid, "at_local": _iso_local(lt) if lt else None,
                      "token": info.get("token"), "primary": info.get("primary"), "pivot": info.get("pivot"),
                      "plan_date": (e.get("payload") or {}).get("plan_date")})
    classes = classify_catches(catches, opens) if opens else {}
    counts = Counter(classes.values())
    return {
        "segments": route_segments(session.get("track"), events),
        "pauses": sum(1 for e in events if e.get("type") == "pause"),
        "conditions": snaps,
        "plan_opens": opens,
        "plan_use": {"by_catch": classes, **{k: counts.get(k, 0) for k in ("primary", "pivot", "other", "unknown", "before", "no_plan_snapshot")}}
        if opens else None,
    }


def plan_comparisons(email: str, lake_key: Optional[str] = None, year: Optional[int] = None) -> Dict[str, Any]:
    """Across session trips where a plan was opened: fish on primary, pivot, other known lures, unknown."""
    from dataclasses import asdict
    from app.services.catches import CatchStore
    from app.services.fishing_sessions import SessionStore
    store = SessionStore()
    catches = [asdict(c) for c in CatchStore().list_by_user(email, limit=100_000)]
    by_id = {c["id"]: c for c in catches}
    sessions = {s["id"]: s for s in store.list(email, limit=10_000, include_track=True)}
    totals = Counter()
    rows = []
    for t in build_trips(catches, sessions.values()):
        if t["kind"] != "session" or (lake_key and t.get("lake_key") != lake_key) or (year and not str(t["date"]).startswith(str(year))):
            continue
        events = store.events(t["session_id"])
        if not any(e.get("type") == "plan_open" for e in events):
            continue
        cs = [by_id[i] for i in t["catch_ids"] if i in by_id]
        x = recap_extras(email, t, cs, sessions.get(t["session_id"]), events)
        use = x["plan_use"] or {}
        for k in ("primary", "pivot", "other", "unknown", "before", "no_plan_snapshot"):
            totals[k] += use.get(k, 0)
        rows.append({"id": t["id"], "date": t["date"], "lake_name": t.get("lake_name"), "catch_count": t["catch_count"],
                     "counts": {k: use.get(k, 0) for k in ("primary", "pivot", "other", "unknown", "before", "no_plan_snapshot")},
                     "by_catch": use.get("by_catch", {})})
    return {
        "trips": rows, "trips_with_plan": len(rows), "zero_fish_trips": sum(1 for r in rows if r["catch_count"] == 0),
        **{k: totals.get(k, 0) for k in ("primary", "pivot", "other", "unknown", "before", "no_plan_snapshot")},
    }
