# apps/api/app/services/chart_builder.py
"""
Build a personal depth chart from one or more sonar scans.

Input: scans (Deeper CSV today) + the lake outline. Output: the grid, the
per-cell confidence and the metadata that personal_charts.PersonalChartStore
stores (same grid contract; see that module).

Rules (Measure -> Calculate, never the other way round):

  - Measured cells (confidence 3) hold soundings. Each scan contributes ONE
    value per cell (its median), then scans are combined (median across scans),
    so a long stop in one spot can't outvote a separate trip.
  - Estimated cells are inverse-distance weighted from measured cells within
    20 m (confidence 2 within 8 m, 1 beyond). A measured cell only contributes
    if the straight line to it stays on water: depths never cross a point,
    island or peninsula.
  - Water = inside the lake outline, PLUS any cell with soundings. Official
    outlines can be wrong; measured water outside them is kept and reported in
    qc["outside_outline"] for review, never silently dropped.
  - Interpolated values are never stored or reused as soundings.

Pure Python (the API has no numpy). Deterministic: the same scans in any order
give byte-identical output.

CLI (until in-app upload exists):
  python -m app.services.chart_builder --outline water.json --gnis 00336603 \
      --name "Fox Lake" --source "Deeper PRO" -o import.json a.csv b.csv
"""

from __future__ import annotations

import array
import bisect
import csv
import datetime
import hashlib
import io
import math
import statistics
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

CELL_M = 3.0
R_NEAR_M = 8.0
R_MAX_M = 20.0
PAD_M = 30.0
MAX_GAP_MS = 4000          # longest GPS gap a ping may be interpolated across
GLITCH_MPS = 3.6           # a fix implying this speed to BOTH neighbours is a glitch
DEPTH_MIN_M, DEPTH_MAX_M = 0.3, 60.0
ELEV_SCALE = 100.0
NODATA = 65535
CONF_NONE, CONF_ESTIMATED, CONF_NEAR, CONF_MEASURED = 0, 1, 2, 3

LatLng = Tuple[float, float]
Ring = List[LatLng]


# ---------------------------------------------------------------- projection
class UTM:
    """Transverse Mercator (GRS80) in the zone of a reference longitude."""

    _a = 6378137.0
    _f = 1 / 298.257222101
    _k0 = 0.9996

    def __init__(self, ref_lng: float):
        self.zone = int((ref_lng + 180) // 6) + 1
        self.cm = -183.0 + 6 * self.zone
        self.e2 = self._f * (2 - self._f)
        self.ep2 = self.e2 / (1 - self.e2)

    def fwd(self, lat: float, lng: float) -> Tuple[float, float]:
        a, k0, e2, ep2 = self._a, self._k0, self.e2, self.ep2
        phi, lam = math.radians(lat), math.radians(lng - self.cm)
        n = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
        t, c, A = math.tan(phi) ** 2, ep2 * math.cos(phi) ** 2, math.cos(phi) * lam
        m = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
                 - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * math.sin(2 * phi)
                 + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * math.sin(4 * phi)
                 - (35 * e2 ** 3 / 3072) * math.sin(6 * phi))
        x = 500000 + k0 * n * (A + (1 - t + c) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * ep2) * A ** 5 / 120)
        y = k0 * (m + n * math.tan(phi) * (A * A / 2 + (5 - t + 9 * c + 4 * c * c) * A ** 4 / 24
                                           + (61 - 58 * t + t * t + 600 * c - 330 * ep2) * A ** 6 / 720))
        return x, y

    def inv(self, x: float, y: float) -> LatLng:
        a, k0, e2, ep2 = self._a, self._k0, self.e2, self.ep2
        m = y / k0
        mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
        e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
        p1 = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
              + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
              + (151 * e1 ** 3 / 96) * math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
        n1 = a / math.sqrt(1 - e2 * math.sin(p1) ** 2)
        t1, c1 = math.tan(p1) ** 2, ep2 * math.cos(p1) ** 2
        r1 = a * (1 - e2) / (1 - e2 * math.sin(p1) ** 2) ** 1.5
        d = (x - 500000) / (n1 * k0)
        lat = p1 - (n1 * math.tan(p1) / r1) * (d * d / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4 / 24
                                              + (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6 / 720)
        lng = (d - (1 + 2 * t1 + c1) * d ** 3 / 6
               + (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5 / 120) / math.cos(p1)
        return math.degrees(lat), self.cm + math.degrees(lng)


# ---------------------------------------------------------------- scans
class Scan:
    """One recording: located soundings plus provenance."""

    def __init__(self, soundings: List[Tuple[int, float, float, float]], *, label: str = "",
                 source: str = "", file_hash: str = "", raw_pings: int = 0, gps_fixes: int = 0):
        self.soundings = soundings          # (t_ms, lat, lng, depth_m)
        self.label, self.source, self.file_hash = label, source, file_hash
        self.raw_pings, self.gps_fixes = raw_pings, gps_fixes

    @property
    def start(self) -> Optional[datetime.datetime]:
        if not self.soundings:
            return None
        return datetime.datetime.fromtimestamp(self.soundings[0][0] / 1000, datetime.timezone.utc)


def parse_deeper_csv(text: str, *, source: str = "Deeper") -> Scan:
    """Deeper export: latitude,longtitude,depth,temperature,time. GPS rows (1 Hz)
    and depth rows (~10 Hz) are separate; depths get a position by time. Exact
    duplicate rows are dropped; the depth echoed on GPS rows is not a reading."""
    gps: List[Tuple[int, float, float]] = []
    pings: List[Tuple[int, float]] = []
    seen = set()
    for row in csv.DictReader(io.StringIO(text)):
        # Deeper exports repeat some rows exactly (5.6% of the Dec 5, 2026 file): count each once
        key = tuple(row.values())
        if key in seen:
            continue
        seen.add(key)
        try:
            t = int(float(row["time"]))
        except (KeyError, TypeError, ValueError):
            continue
        lat = (row.get("latitude") or "").strip()
        lng = (row.get("longtitude") or row.get("longitude") or "").strip()
        dep = (row.get("depth") or "").strip()
        if lat and lng:
            gps.append((t, float(lat), float(lng)))
        elif dep:
            pings.append((t, float(dep)))
    gps.sort()
    pings.sort()
    clean = _drop_glitches(gps)
    ts = [g[0] for g in clean]
    out: List[Tuple[int, float, float, float]] = []
    for t, d in pings:
        if not (DEPTH_MIN_M < d < DEPTH_MAX_M):
            continue
        i = bisect.bisect_left(ts, t)
        if i == 0 or i >= len(ts):
            continue
        p, q = clean[i - 1], clean[i]
        if q[0] - p[0] > MAX_GAP_MS:
            continue
        u = (t - p[0]) / (q[0] - p[0])
        out.append((t, p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u, d))
    return Scan(out, source=source, file_hash=hashlib.sha256(text.encode()).hexdigest(),
                raw_pings=len(pings), gps_fixes=len(gps))


def _drop_glitches(gps: List[Tuple[int, float, float]]) -> List[Tuple[int, float, float]]:
    if len(gps) < 3:
        return gps

    def mps(a, b):
        dt = (b[0] - a[0]) / 1000
        if dt <= 0:
            return 1e9
        return math.hypot((b[1] - a[1]) * 110540, (b[2] - a[2]) * 111320 * math.cos(math.radians(a[1]))) / dt

    keep = [gps[0]]
    for i in range(1, len(gps) - 1):
        if mps(gps[i - 1], gps[i]) > GLITCH_MPS and mps(gps[i], gps[i + 1]) > GLITCH_MPS:
            continue
        keep.append(gps[i])
    keep.append(gps[-1])
    return keep


# ---------------------------------------------------------------- outline
def outline_rings(water: Dict[str, Any]) -> List[Ring]:
    """Rings from a lake record: 'pieces' (polygons of rings, holes included) if
    present, else 'anchors' (+ 'islands'). Points are {'lat','lng'} dicts."""
    rings: List[Ring] = []
    pieces = water.get("pieces")
    if pieces:
        for poly in pieces:
            for ring in poly:
                rings.append([(p["lat"], p["lng"]) for p in ring])
    else:
        rings.append([(p["lat"], p["lng"]) for p in water.get("anchors") or []])
        for isl in water.get("islands") or []:
            rings.append([(p["lat"], p["lng"]) for p in isl])
    return [r for r in rings if len(r) >= 3]


# ---------------------------------------------------------------- build
def build_chart(scans: Sequence[Scan], rings: Sequence[Ring], *, lake_gnis_id: str = "",
                lake_name: str = "", source: str = "", lake_acres: Optional[float] = None,
                cell_m: float = CELL_M, validate: bool = True) -> Dict[str, Any]:
    """Returns {"meta", "grid" (bytes), "conf" (bytes), "report"}."""
    # Order-independence: process scans sorted by content hash.
    scans = sorted((s for s in scans if s.soundings), key=lambda s: (s.file_hash, s.soundings[0][0]))
    if not scans:
        raise ValueError("no located soundings in any scan")
    ref_lng = statistics.median(p[2] for s in scans for p in s.soundings[:: max(1, len(s.soundings) // 200)])
    utm = UTM(ref_lng)
    proj = [[(t,) + utm.fwd(la, ln) + (d,) for t, la, ln, d in s.soundings] for s in scans]
    xs = [p[1] for P in proj for p in P]
    ys = [p[2] for P in proj for p in P]
    x0 = math.floor((min(xs) - PAD_M) / cell_m) * cell_m
    y0 = math.floor((min(ys) - PAD_M) / cell_m) * cell_m
    W = int((max(xs) + PAD_M - x0) / cell_m) + 1
    H = int((max(ys) + PAD_M - y0) / cell_m) + 1
    # grid index: col c east, row r north-up internally as y index (r=0 south)
    uring = [[utm.fwd(la, ln) for la, ln in ring] for ring in rings]
    inside = _raster_inside(uring, x0, y0, W, H, cell_m)

    def bin_scan(P) -> Dict[int, float]:
        acc: Dict[int, List[float]] = {}
        for _, x, y, d in P:
            c, r = int((x - x0) // cell_m), int((y - y0) // cell_m)
            acc.setdefault(r * W + c, []).append(d)
        return {k: statistics.median(v) for k, v in acc.items()}

    def combine(per_scan: List[Dict[int, float]]) -> Dict[int, float]:
        vals: Dict[int, List[float]] = {}
        for cells in per_scan:
            for k, v in cells.items():
                vals.setdefault(k, []).append(v)
        return {k: statistics.median(v) for k, v in vals.items()}

    measured = combine([bin_scan(P) for P in proj])
    water = bytearray(inside)
    outside = [k for k in measured if not inside[k]]
    for k in outside:
        water[k] = 1                       # measured water is water, outline or not

    est = _interpolate(measured, water, W, H, cell_m)

    # ---- encode (row 0 = north)
    max_depth = max(list(measured.values()) + [v for v, _ in est.values()])
    offset = -30.0 if max_depth < 29 else -float(math.ceil(max_depth + 5))
    grid = array.array("H")
    conf = array.array("B")
    n = {CONF_MEASURED: 0, CONF_NEAR: 0, CONF_ESTIMATED: 0}
    for r in range(H - 1, -1, -1):
        for c in range(W):
            k = r * W + c
            if k in measured:
                v, cl = measured[k], CONF_MEASURED
            elif k in est:
                v, dist = est[k]
                cl = CONF_NEAR if dist <= R_NEAR_M else CONF_ESTIMATED
            else:
                grid.append(NODATA)
                conf.append(CONF_NONE)
                continue
            grid.append(int(round((-v - offset) * ELEV_SCALE)))
            conf.append(cl)
            if inside[k]:
                n[cl] += 1
    if grid.itemsize != 2:
        raise RuntimeError("uint16 grid expected")
    if __import__("sys").byteorder != "little":
        grid.byteswap()

    acre = cell_m * cell_m / 4046.86
    if lake_acres is None:
        lake_acres = sum(inside) * acre
    corners = [utm.inv(x0, y0 + H * cell_m), utm.inv(x0 + W * cell_m, y0 + H * cell_m),
               utm.inv(x0 + W * cell_m, y0), utm.inv(x0, y0)]          # NW, NE, SE, SW as (lat, lng)
    lats, lngs = [p[0] for p in corners], [p[1] for p in corners]
    dates = sorted(s.start for s in scans if s.start)
    fmt = lambda d: d.strftime("%b %-d, %Y")  # noqa: E731
    qc = {
        "outside_outline": {
            "measured_cells": len(outside),
            "acres": round(len(outside) * acre, 2),
            "max_m_from_outline": round(_max_dist_outside(outside, inside, W, H, cell_m), 1),
        },
        # How much the measured-cell count moves with grid alignment alone
        # (algorithmic variation, not measurement uncertainty).
        "measured_cells_by_grid_origin": _origin_sensitivity(proj, cell_m),
        "interpolation": "IDW, 20 m, water line-of-sight",
        "aggregation": "median per scan, then median across scans",
    }
    meta = {
        "lake_gnis_id": lake_gnis_id, "lake_name": lake_name,
        "width": W, "height": H, "cell_m": cell_m,
        "elev_offset_m": offset, "elev_scale": ELEV_SCALE,
        "corners": [[ln, la] for la, ln in corners],
        "bbox": [min(lngs), min(lats), max(lngs), max(lats)],
        "scan_date": fmt(dates[-1]) if dates else "",
        "source": source or (scans[0].source if scans else ""),
        "soundings": sum(len(s.soundings) for s in scans),
        "coverage": {"measured": round(n[CONF_MEASURED] * acre, 1), "near": round(n[CONF_NEAR] * acre, 1),
                     "far": round(n[CONF_ESTIMATED] * acre, 1), "lake": round(lake_acres, 1)},
        "validation": _validate(proj, water, W, H, x0, y0, cell_m) if validate else None,
        "scans": [{"date": fmt(s.start) if s.start else "", "label": s.label, "source": s.source,
                   "file_sha256": s.file_hash, "soundings": len(s.soundings), "raw_pings": s.raw_pings,
                   "gps_fixes": s.gps_fixes} for s in scans],
        "qc": qc,
    }
    return {"meta": meta, "grid": grid.tobytes(), "conf": conf.tobytes(), "report": qc}


def _raster_inside(urings, x0, y0, W, H, cell) -> bytearray:
    """Even-odd fill of all rings (holes = islands), sampled at cell centres."""
    out = bytearray(W * H)
    for r in range(H):
        y = y0 + (r + 0.5) * cell
        xs: List[float] = []
        for ring in urings:
            m = len(ring)
            for i in range(m):
                (x1, y1), (x2, y2) = ring[i], ring[i - 1]
                if (y1 > y) != (y2 > y):
                    xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        xs.sort()
        for a, b in zip(xs[0::2], xs[1::2]):
            c0 = max(0, int(math.ceil((a - x0) / cell - 0.5)))
            c1 = min(W - 1, int(math.floor((b - x0) / cell - 0.5)))
            for c in range(c0, c1 + 1):
                out[r * W + c] = 1
    return out


def _line_on_water(water, W, c0, r0, c1, r1) -> bool:
    """Every cell the segment between two cell centres passes through is water."""
    dc, dr = c1 - c0, r1 - r0
    steps = 3 * max(abs(dc), abs(dr))
    for s in range(1, steps):
        c = int(math.floor(c0 + 0.5 + dc * s / steps))
        r = int(math.floor(r0 + 0.5 + dr * s / steps))
        if not water[r * W + c]:
            return False
    return True


def _idw_at(measured: Dict[int, float], water, W, H, cell, c, r):
    rc = int(R_MAX_M / cell) + 1
    num = den = 0.0
    best = 1e9
    for dr in range(-rc, rc + 1):
        rr = r + dr
        if rr < 0 or rr >= H:
            continue
        for dc in range(-rc, rc + 1):
            cc = c + dc
            if cc < 0 or cc >= W:
                continue
            v = measured.get(rr * W + cc)
            if v is None:
                continue
            dist = math.hypot(dc, dr) * cell
            if dist > R_MAX_M or not _line_on_water(water, W, c, r, cc, rr):
                continue
            best = min(best, dist)
            w = 1.0 / max(dist, 1.5) ** 2
            num += w * v
            den += w
    return (num / den, best) if den else None


def _interpolate(measured, water, W, H, cell) -> Dict[int, Tuple[float, float]]:
    rc = int(R_MAX_M / cell) + 1
    cand = set()
    for k in measured:
        r, c = divmod(k, W)
        for rr in range(max(0, r - rc), min(H, r + rc + 1)):
            for cc in range(max(0, c - rc), min(W, c + rc + 1)):
                j = rr * W + cc
                if water[j] and j not in measured:
                    cand.add(j)
    out = {}
    for j in sorted(cand):
        r, c = divmod(j, W)
        got = _idw_at(measured, water, W, H, cell, c, r)
        if got:
            out[j] = got
    return out


def _max_dist_outside(outside, inside, W, H, cell) -> float:
    if not outside:
        return 0.0
    rc = 34   # ~100 m search
    best_all = 0.0
    for k in outside:
        r, c = divmod(k, W)
        best = None
        for dr in range(-rc, rc + 1):
            for dc in range(-rc, rc + 1):
                rr, cc = r + dr, c + dc
                if 0 <= rr < H and 0 <= cc < W and inside[rr * W + cc]:
                    d = math.hypot(dr, dc)
                    if best is None or d < best:
                        best = d
        best_all = max(best_all, (best if best is not None else rc) * cell)
    return best_all


def _origin_sensitivity(proj, cell) -> Dict[str, int]:
    counts = []
    for ox, oy in ((0, 0), (0.5, 0), (0, 0.5), (0.5, 0.5)):
        cells = {(math.floor(x / cell + ox), math.floor(y / cell + oy)) for P in proj for _, x, y, _ in P}
        counts.append(len(cells))
    return {"min": min(counts), "max": max(counts)}


def _validate(proj, water, W, H, x0, y0, cell) -> Dict[str, Any]:
    """Hold out every 5th minute, rebuild from the rest, predict held-out cells.
    Internal agreement, not survey-grade accuracy."""
    def cells_of(points):
        per_scan = []
        for P in points:
            acc: Dict[int, List[float]] = {}
            for _, x, y, d in P:
                acc.setdefault(int((y - y0) // cell) * W + int((x - x0) // cell), []).append(d)
            per_scan.append({k: statistics.median(v) for k, v in acc.items()})
        vals: Dict[int, List[float]] = {}
        for cs in per_scan:
            for k, v in cs.items():
                vals.setdefault(k, []).append(v)
        return {k: statistics.median(v) for k, v in vals.items()}

    held = lambda t: (t // 60000) % 5 == 0  # noqa: E731
    train = cells_of([[p for p in P if not held(p[0])] for P in proj])
    test = cells_of([[p for p in P if held(p[0])] for P in proj])
    bins = {"0-3 m": [], "3-8 m": [], "8-15 m": [], "15-20 m": []}
    for k, obs in sorted(test.items()):
        if k in train:
            continue
        r, c = divmod(k, W)
        got = _idw_at(train, water, W, H, cell, c, r)
        if not got:
            continue
        pred, dist = got
        key = "0-3 m" if dist < 3 else "3-8 m" if dist < 8 else "8-15 m" if dist < 15 else "15-20 m"
        bins[key].append((pred - obs) * 3.28084)
    out = {}
    for key, e in bins.items():
        if not e:
            continue
        ab = sorted(abs(v) for v in e)
        out[key] = {"n": len(e), "median": round(ab[len(ab) // 2], 2), "p90": round(ab[int(len(ab) * 0.9)], 2),
                    "bias": round(sum(e) / len(e), 2)}
    return out


# ---------------------------------------------------------------- CLI
def _main(argv: Optional[Iterable[str]] = None) -> None:
    import argparse
    import base64
    import json

    ap = argparse.ArgumentParser(description="Build a personal chart import JSON from sonar CSVs.")
    ap.add_argument("csv", nargs="+")
    ap.add_argument("--outline", required=True, help="lake JSON with 'pieces' or 'anchors'")
    ap.add_argument("--gnis", default="")
    ap.add_argument("--name", default="")
    ap.add_argument("--source", default="Deeper")
    ap.add_argument("-o", "--out", required=True)
    a = ap.parse_args(list(argv) if argv is not None else None)
    water = json.load(open(a.outline))
    scans = []
    for path in a.csv:
        s = parse_deeper_csv(open(path, newline="").read(), source=a.source)
        s.label = path.rsplit("/", 1)[-1]
        scans.append(s)
    res = build_chart(scans, outline_rings(water), lake_gnis_id=a.gnis, lake_name=a.name,
                      source=a.source, lake_acres=water.get("acres"))
    json.dump({"meta": res["meta"], "grid_b64": base64.b64encode(res["grid"]).decode(),
               "conf_b64": base64.b64encode(res["conf"]).decode()}, open(a.out, "w"))
    print(json.dumps({k: res["meta"][k] for k in ("coverage", "validation", "soundings", "qc")}, indent=1))


if __name__ == "__main__":
    _main()
