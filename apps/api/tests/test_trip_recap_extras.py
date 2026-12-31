import unittest

from app.services.trips import classify_catches, route_segments


def pt(ts, lat=33.0, lng=-84.0):
    return {"ts": ts * 1000, "lat": lat, "lng": lng}


class RouteSegmentTests(unittest.TestCase):
    def test_breaks_at_long_gaps_and_pauses_never_bridges(self):
        base = 1_700_000_000
        track = [pt(base), pt(base + 10, 33.001), pt(base + 20, 33.002),          # segment 1
                 pt(base + 500, 33.01), pt(base + 510, 33.011),                    # after a 480 s GPS gap
                 pt(base + 520, 33.012), pt(base + 530, 33.013)]
        events = [{"type": "pause", "ts": (base + 515) * 1000}, {"type": "resume", "ts": (base + 518) * 1000}]
        segs = route_segments(track, events)
        self.assertEqual(len(segs), 3)
        self.assertEqual(len(segs[0]), 3)

    def test_single_points_are_not_drawn(self):
        self.assertEqual(route_segments([pt(1)], []), [])


def catch(cid, time, lure):
    return {"id": cid, "date": "2026-12-12", "time": time, "lure": lure}


class PlanAccountingTests(unittest.TestCase):
    def test_most_recent_plan_before_each_catch(self):
        opens = [
            {"event_id": "a", "at_local": "2026-12-12T08:04", "primary": "paddle tail swimbait", "pivot": "wacky rig"},
            {"event_id": "b", "at_local": "2026-12-12T10:00", "primary": "jerkbait", "pivot": "Drop-Shot"},
        ]
        cs = [catch("c0", "07:50", "jerkbait"), catch("c1", "08:16", "Paddle Tail Swimbait"), catch("c2", "08:43", "wacky_rig"),
              catch("c3", "09:27", "jerkbait"), catch("c4", "10:20", "jerkbait"), catch("c5", "10:40", "dropshot"),
              catch("c6", "11:00", "")]
        got = classify_catches(cs, opens)
        self.assertEqual(got, {"c0": "before", "c1": "primary", "c2": "pivot", "c3": "other", "c4": "primary",
                               "c5": "pivot", "c6": "unknown"})

    def test_a_plan_that_cant_be_found_is_flagged_not_guessed(self):
        got = classify_catches([catch("c1", "09:00", "jerkbait")], [{"at_local": "2026-12-12T08:00", "primary": None, "pivot": None}])
        self.assertEqual(got["c1"], "no_plan_snapshot")


if __name__ == "__main__":
    unittest.main()
