# apps/api/app/services/data_export.py
"""
Download my data ("Manage data & privacy"): one ZIP with everything stored for
an account.

Coverage is the same table list account deletion uses (account_deletion.TABLES),
so whatever deletion removes, export includes; a new table added there shows up
here automatically.

ZIP contents:
  README.txt      what each file is
  catches.csv     one row per catch (opens in Excel / Numbers / Sheets)
  waypoints.gpx   saved waypoints (imports into Garmin, Lowrance, Humminbird,
                  Navionics, Google Earth)
  sessions.gpx    one track per Finder session that recorded GPS
  trips.json      trips as Journey shows them (services/trips.py)
  data/<table>.json  every stored row, table by table

Left out:
  - Push device tokens (the token column; a device credential, not the user's data).
  - Binary depth grids of personal charts (listed with their size; the chart's
    settings are included).
  - Payment records kept after deletion (StoreKit transactions, Stripe webhook
    logs) aren't part of the account's data tables; the subscriber record is.
  - Photos are copied into photos/ (the bucket is private; links would expire).
    catches.csv names each catch's file in photo_file.
"""

from __future__ import annotations

import csv
import io
import json
import zipfile
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
from xml.sax.saxutils import escape

from app.services.account_deletion import TABLES, _Db

DROP_COLUMNS = {"device_tokens": {"token", "device_token"}}

CATCH_COLUMNS = [
    "date", "time", "species", "weight", "length", "lure", "color", "notes", "lake_name", "city", "state",
    "lat", "lng", "temp", "wind_speed", "wind_direction", "pressure", "sky_condition", "water_temp",
    "photo_file", "photo_url", "session_id", "lake_key", "id", "created_at",
]

MAX_PHOTO_BYTES = 400 * 1024 * 1024   # whole export; beyond this, photos stay as links


def _json_safe(v: Any) -> Any:
    if isinstance(v, (bytes, bytearray, memoryview)):
        return {"binary_bytes": len(bytes(v)), "note": "binary data not included"}
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, str) and v[:1] in "[{":
        try:
            return json.loads(v)
        except ValueError:
            return v
    return v


def collect(email: str, data_dir: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
    """{table: [rows]} for every account table, JSON-safe, secrets dropped."""
    email = email.lower().strip()
    if not email:
        raise ValueError("email required")
    db = _Db(data_dir)
    out: Dict[str, List[Dict[str, Any]]] = {}
    try:
        for table, col, filename in TABLES:
            drop = DROP_COLUMNS.get(table, set())
            out[table] = [{k: _json_safe(v) for k, v in row.items() if k not in drop}
                          for row in db.select(table, filename, col, email)]
    finally:
        db.close()
    return out


# ---------------------------------------------------------------- formats
def catches_csv(catches: List[Dict[str, Any]]) -> str:
    cols = CATCH_COLUMNS + sorted({k for c in catches for k in c} - set(CATCH_COLUMNS) - {"email"})
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore")
    w.writeheader()
    for c in sorted(catches, key=lambda c: (str(c.get("date") or ""), str(c.get("time") or ""))):
        w.writerow({k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in c.items()})
    return buf.getvalue()


def _gpx(body: List[str]) -> str:
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<gpx version="1.1" creator="Clarity" xmlns="http://www.topografix.com/GPX/1/1">\n'
            + "\n".join(body) + "\n</gpx>\n")


def _num(v) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def waypoints_gpx(waypoints: List[Dict[str, Any]]) -> str:
    body = []
    for w in waypoints:
        lat, lng = _num(w.get("lat")), _num(w.get("lng"))
        if lat is None or lng is None or w.get("deleted"):
            continue
        desc = " · ".join(str(x) for x in (w.get("lake_name"), w.get("category"),
                                          f"{w['depth_ft']} ft" if w.get("depth_ft") is not None else None,
                                          w.get("note")) if x)
        body.append(f'  <wpt lat="{lat:.7f}" lon="{lng:.7f}"><name>{escape(str(w.get("name") or "Waypoint"))}</name>'
                    + (f"<desc>{escape(desc)}</desc>" if desc else "") + "</wpt>")
    return _gpx(body)


def _iso(ts_ms) -> Optional[str]:
    t = _num(ts_ms)
    if t is None:
        return None
    return datetime.fromtimestamp(t / 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sessions_gpx(sessions: List[Dict[str, Any]]) -> str:
    body = []
    for s in sorted(sessions, key=lambda s: str(s.get("started_at") or "")):
        track = s.get("track") if isinstance(s.get("track"), list) else []
        pts = []
        for p in track:
            if not isinstance(p, dict):
                continue
            lat, lng = _num(p.get("lat")), _num(p.get("lng"))
            if lat is None or lng is None:
                continue
            t = _iso(p.get("ts"))
            pts.append(f'      <trkpt lat="{lat:.7f}" lon="{lng:.7f}">' + (f"<time>{t}</time>" if t else "") + "</trkpt>")
        if not pts:
            continue
        name = f"{s.get('lake_name') or 'Session'} {str(s.get('started_at') or '')[:10]}".strip()
        body.append(f"  <trk><name>{escape(name)}</name>\n    <trkseg>\n" + "\n".join(pts) + "\n    </trkseg>\n  </trk>")
    return _gpx(body)


README = """Clarity data export for {email}
Created {created} (UTC)

catches.csv     Every catch you logged, one per row. photo_file is the catch's
                photo in photos/ (photo_url is a private link that expires).
photos/         Your catch photos.
videos/         Your Catch Highlights clips (data/catch_media.json names each
                clip's file in video_file).
photos/ also holds each catch's extra photos (photo_file in data/catch_media.json).
waypoints.gpx   Your waypoints. Import into Garmin, Lowrance, Humminbird,
                Navionics or Google Earth.
sessions.gpx    GPS tracks recorded during Finder sessions.
trips.json      Your trips as Journey groups them.
data/           Everything stored for your account, one JSON file per table.

Counts:
{counts}

Not included: push-notification device tokens, the binary depth grids of
personal charts (their settings are in data/personal_charts.json), and copies
of fishfinder files you uploaded (each is listed in data/sonar_scans.json).
"""


def _fetch_photos(catches: List[Dict[str, Any]]) -> Dict[str, bytes]:
    """{zip path: bytes} for the account's catch photos (best effort); sets photo_file on
    each catch whose photo was copied."""
    from app.services.storage import photo_key
    keyed = [(c, k) for c in catches if (k := photo_key(c.get("photo_url")))]
    return _copy_objects(keyed, "photo_file", "photos/")


def _copy_objects(keyed, field: str, folder: str, budget: Optional[List[int]] = None) -> Dict[str, bytes]:
    """{zip path: bytes} for (row, storage key) pairs, setting row[field] to the path of each
    copied file. budget = [bytes used] shared across calls, capped at MAX_PHOTO_BYTES."""
    from app.services.storage import StorageService
    if not keyed:
        return {}
    svc = StorageService()
    if not svc.s3:
        return {}
    out: Dict[str, bytes] = {}
    used = budget if budget is not None else [0]
    for c, key in keyed:
        path = folder + key.rsplit("/", 1)[-1]
        if path in out:
            c[field] = path
            continue
        try:
            body = svc.s3.get_object(Bucket=svc.bucket_name, Key=key)["Body"].read()
        except Exception as e:  # a missing photo must not fail the export
            print(f"[export] {key} skipped: {type(e).__name__}")
            continue
        if used[0] + len(body) > MAX_PHOTO_BYTES:
            break
        used[0] += len(body)
        out[path] = body
        c[field] = path
    return out


def build_zip(email: str, data_dir: Optional[str] = None) -> bytes:
    data = collect(email, data_dir)
    from app.services.storage import sign_media
    photos = _fetch_photos(data.get("catches", []))
    # Highlight clips (up to the same size limit; beyond it, the files list them)
    media = [m for m in data.get("catch_media", []) if m.get("storage_key") and m.get("status") == "ready"]
    budget = [sum(len(b) for b in photos.values())]
    photos.update(_copy_objects([(m, m["storage_key"]) for m in media if m.get("kind") == "photo"], "photo_file", "photos/", budget))
    photos.update(_copy_objects([(m, m["storage_key"]) for m in media if m.get("kind") != "photo"], "video_file", "videos/", budget))
    data = sign_media(data)   # any photo link left in the files is a private, expiring one
    from app.services.trips import build_trips
    try:
        trips = build_trips(data.get("catches", []), data.get("fishing_sessions", []))
    except Exception as e:  # export must not fail on a derived view
        trips = [{"error": f"trips unavailable: {type(e).__name__}"}]
    counts = "\n".join(f"  {t}: {len(rows)}" for t, rows in data.items() if rows) or "  (no data stored)"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("README.txt", README.format(email=email.lower().strip(), counts=counts,
                                               created=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")))
        z.writestr("catches.csv", catches_csv(data.get("catches", [])))
        z.writestr("waypoints.gpx", waypoints_gpx(data.get("waypoints", [])))
        z.writestr("sessions.gpx", sessions_gpx(data.get("fishing_sessions", [])))
        z.writestr("trips.json", json.dumps(sign_media(trips), indent=2, default=str))
        for path, body in photos.items():
            z.writestr(path, body, compress_type=zipfile.ZIP_STORED)   # JPEGs don't compress
        for table, rows in data.items():
            if rows:
                z.writestr(f"data/{table}.json", json.dumps(rows, indent=2, default=str))
    return buf.getvalue()
