"""Chart builder tests. Run from apps/api:  python3 -m unittest discover -s tests -v

Fox Lake regression runs only when CLARITY_FOX_CSV_DIR points at the folder with
scan_data_20230716074159.csv and scan_data_20230723074307.csv (user data, not in
the repo) and CLARITY_FOX_OUTLINE at the lake JSON.
"""
import base64
import json
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app.services import chart_builder as cb  # noqa: E402

LAT0, LNG0 = 33.44, -83.73
MX, MY = 111320 * math.cos(math.radians(LAT0)), 110540


def ll(x, y):
    """Metres east/north of the origin -> (lat, lng)."""
    return LAT0 + y / MY, LNG0 + x / MX


def ring(pts):
    return [ll(x, y) for x, y in pts]


def line_scan(x, y0, y1, depth, *, t0=0, step=1.0, h="a", pings_per_point=1):
    s = []
    t = t0
    y = y0
    while y <= y1:
        la, ln = ll(x, y)
        for _ in range(pings_per_point):
            s.append((t, la, ln, depth))
            t += 100
        y += step
    return cb.Scan(s, file_hash=h, source="test")


def decode(res):
    m = res["meta"]
    W, H = m["width"], m["height"]
    import array
    g = array.array("H")
    g.frombytes(res["grid"])
    conf = res["conf"]
    utm = cb.UTM(LNG0)
    nw, ne, se, sw = m["corners"]          # [lng, lat]
    x0, ytop = utm.fwd(nw[1], nw[0])
    cells = {}
    for r in range(H):
        for c in range(W):
            i = r * W + c
            if conf[i]:
                x = x0 + (c + 0.5) * m["cell_m"]
                y = ytop - (r + 0.5) * m["cell_m"]
                depth = -((g[i] / m["elev_scale"]) + m["elev_offset_m"])
                cells[(x, y)] = (depth, conf[i])
    return cells, utm


LAKE = ring([(0, 0), (200, 0), (200, 200), (0, 200)])
# A 9 m wide strip of land (island) running north-south through the middle.
STRIP = ring([(95, 20), (104, 20), (104, 180), (95, 180)])


class ChartBuilderTests(unittest.TestCase):
    def test_estimates_do_not_cross_land(self):
        west = line_scan(90, 30, 170, 2.0)      # 5 m west of the strip
        res = cb.build_chart([west], [LAKE, STRIP], validate=False)
        cells, utm = decode(res)
        ox, oy = utm.fwd(LAT0, LNG0)
        east = [(x - ox, y - oy) for (x, y), (d, k) in cells.items()
                if x - ox > 104 and 40 < y - oy < 160]
        west_est = [1 for (x, y), (d, k) in cells.items() if 80 < x - ox < 95 and k in (1, 2)]
        self.assertTrue(west_est, "should estimate on the scanned side")
        self.assertEqual(east, [], "no depths may leak across the strip of land")

    def test_without_land_estimates_reach_across(self):
        west = line_scan(90, 30, 170, 2.0)
        res = cb.build_chart([west], [LAKE], validate=False)
        cells, utm = decode(res)
        ox, _ = utm.fwd(LAT0, LNG0)
        self.assertTrue(any(x - ox > 104 for (x, y) in cells), "control: open water is filled")

    def test_order_independent(self):
        a = line_scan(50, 20, 180, 3.0, h="a")
        b = line_scan(150, 20, 180, 4.0, t0=10_000_000, h="b")
        r1 = cb.build_chart([a, b], [LAKE], validate=False)
        r2 = cb.build_chart([b, a], [LAKE], validate=False)
        self.assertEqual(r1["grid"], r2["grid"])
        self.assertEqual(r1["conf"], r2["conf"])
        self.assertEqual(json.dumps(r1["meta"], sort_keys=True), json.dumps(r2["meta"], sort_keys=True))

    def test_long_stop_does_not_outvote_another_trip(self):
        la, ln = ll(100, 100)
        sit = cb.Scan([(i * 100, la, ln, 5.0) for i in range(1000)], file_hash="sit")
        passby = cb.Scan([(10_000_000, la, ln, 3.0)], file_hash="pass")
        cells, _ = decode(cb.build_chart([sit, passby], [LAKE], validate=False))
        measured = [d for d, k in cells.values() if k == 3]
        self.assertEqual(len(measured), 1)
        self.assertAlmostEqual(measured[0], 4.0, places=2)

    def test_measured_outside_outline_kept_and_flagged(self):
        inside = line_scan(100, 50, 150, 2.0, h="in")
        la, ln = ll(215, 100)                  # 15 m beyond the east shore
        out = cb.Scan([(99_000_000, la, ln, 1.5)], file_hash="out")
        res = cb.build_chart([inside, out], [LAKE], validate=False)
        qc = res["meta"]["qc"]["outside_outline"]
        self.assertEqual(qc["measured_cells"], 1)
        self.assertGreater(qc["max_m_from_outline"], 10)
        cells, _ = decode(res)
        self.assertTrue(any(k == 3 and abs(d - 1.5) < 0.01 for d, k in cells.values()))

    def test_measured_cells_are_never_interpolated_values(self):
        a = line_scan(50, 20, 180, 3.0)
        cells, _ = decode(cb.build_chart([a], [LAKE], validate=False))
        self.assertTrue(all(abs(d - 3.0) < 0.01 for d, k in cells.values() if k == 3))

    def test_parse_deeper_csv_interpolates_and_respects_gaps(self):
        rows = ["latitude,longtitude,depth,temperature,time",
                f"{LAT0},{LNG0},,,0",
                ",,2.0,30,500",                                   # between fixes 0 and 1000
                f"{LAT0 + 0.0001},{LNG0},,,1000",
                ",,2.5,30,3000",                                  # 1000 -> 6000: 5 s gap, rejected
                f"{LAT0 + 0.0002},{LNG0},,,6000",
                ",,0.1,30,6500",                                  # too shallow, rejected
                f"{LAT0 + 0.0003},{LNG0},,,7000"]
        s = cb.parse_deeper_csv("\n".join(rows))
        self.assertEqual(len(s.soundings), 1)
        t, la, ln, d = s.soundings[0]
        self.assertAlmostEqual(la, LAT0 + 0.00005, places=7)
        self.assertEqual(d, 2.0)
        self.assertEqual(s.gps_fixes, 4)


@unittest.skipUnless(os.environ.get("CLARITY_FOX_CSV_DIR") and os.environ.get("CLARITY_FOX_OUTLINE"),
                     "Fox Lake CSVs not available")
class FoxLakeRegression(unittest.TestCase):
    """Numbers from the Dec 1, 2026 reproduction. A change here must be explained."""

    def test_fox_two_scans(self):
        d = os.environ["CLARITY_FOX_CSV_DIR"]
        scans = [cb.parse_deeper_csv(open(os.path.join(d, f), newline="").read())
                 for f in ("scan_data_20230716074159.csv", "scan_data_20230723074307.csv")]
        self.assertEqual([s.raw_pings for s in scans], [93358, 122732])
        self.assertEqual([s.gps_fixes for s in scans], [9707, 12699])
        water = json.load(open(os.environ["CLARITY_FOX_OUTLINE"]))
        res = cb.build_chart(scans, cb.outline_rings(water), lake_acres=water.get("acres"))
        m = res["meta"]
        self.assertEqual(m["soundings"], 213047)
        self.assertEqual(m["coverage"], {"measured": 2.7, "near": 7.2, "far": 10.2, "lake": 72.9})
        self.assertEqual(m["qc"]["outside_outline"]["measured_cells"], 20)
        self.assertEqual(sum(1 for b in res["conf"] if b == 3), 1231)
        self.assertEqual(m["scan_date"], "Jul 23, 2023")


if __name__ == "__main__":
    unittest.main()
