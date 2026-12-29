"""Target-first strategy (engine/strategy.py) on the real knowledge base."""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.engine import kb  # noqa: E402
from app.engine.conditions import Conditions  # noqa: E402
from app.engine.strategy import Evidence, Window, evidence_for, rank_targets, select_strategy, target_count  # noqa: E402

EST = timezone(timedelta(hours=-5))


def cond(**kw):
    base = dict(phase="winter", water_temp_f=45.0, water_temp_measured=False, clarity="stained", light="low_light",
                wind="breezy", wind_mph=9.0, front="stable", access="boat")
    base.update(kw)
    return Conditions(**base)


def window(h=4.0, start=(13, 30)):
    s = datetime(2026, 12, 28, start[0], start[1], tzinfo=EST)
    return Window(s, s + timedelta(minutes=int(h * 60)))


class StrategyTests(unittest.TestCase):
    def test_a_slow_primary_doesnt_force_a_fast_pivot(self):
        from app.engine.score import FAST
        s = select_strategy(cond(), window=window(1.5), evidence=Evidence(waypoints=[{"id": "1", "name": "Rock point",
                                                                                      "category": "rock", "tags": ["point"]}]))
        self.assertNotIn(s["primary"]["family"], FAST)
        self.assertNotIn(s["secondary"]["family"], FAST)      # 45°F winter: the best other presentation is slow too
        self.assertNotEqual(s["primary"]["family"], s["secondary"]["family"])

    def test_trip_length_sets_how_many_targets(self):
        self.assertEqual([target_count(m) for m in (60, 90, 120, 240, 360, 720)], [2, 2, 2, 3, 4, 5])
        s90 = select_strategy(cond(), window=window(1.5))
        s4h = select_strategy(cond(), window=window(4))
        self.assertEqual(len(s90["targets"]), 2)
        self.assertEqual(len(s4h["targets"]), 3)

    def test_each_pattern_has_three_target_cards(self):
        for h in (1.5, 4):
            s = select_strategy(cond(), window=window(h))
            self.assertEqual(len(s["primary"]["targets"]), 3)
            self.assertEqual(len(s["secondary"]["targets"]), 3)
            self.assertEqual(len(set(s["primary"]["targets"])), 3)

    def test_targets_come_first_and_the_primary_lure_suits_the_leading_target(self):
        s = select_strategy(cond(), window=window(4))
        lead = s["targets"][0]["target"]
        self.assertIn(lead, kb.lures()[s["primary"]["lure"]].get("targets") or [])
        self.assertFalse(s["primary"]["weak_target_fit"])
        self.assertNotEqual(s["primary"]["family"], s["secondary"]["family"])

    def test_a_saved_waypoint_makes_its_target_identified_and_raises_it(self):
        base, _ = rank_targets(cond(), Evidence())
        names = [t["target"] for t in base]
        low = next(t for t in reversed(names) if t in ("docks", "laydowns", "riprap"))
        ev = Evidence(waypoints=[{"id": "w1", "name": "Big dock", "category": "dock" if low == "docks" else
                                  ("laydown" if low == "laydowns" else "rock"), "tags": []}])
        ranked, _ = rank_targets(cond(), ev)
        t = next(x for x in ranked if x["target"] == low)
        self.assertEqual(t["evidence"], "identified")
        self.assertEqual(t["waypoints"][0]["name"], "Big dock")
        self.assertLess([x["target"] for x in ranked].index(low), names.index(low))

    def test_no_saved_evidence_means_exploratory_and_no_mapped_claim(self):
        s = select_strategy(cond(), window=window(2))
        self.assertFalse(s["has_mapped_targets"])
        self.assertTrue(all(t["evidence"] == "exploratory" and not t["waypoints"] for t in s["targets"]))

    def test_feature_tags_count_as_evidence(self):
        self.assertEqual(evidence_for("depth breaks", Evidence(waypoints=[{"category": "other", "tags": ["break"]}]))[0]["name"], None)
        self.assertEqual(evidence_for("docks", Evidence(waypoints=[{"category": "grass", "tags": []}])), [])

    def test_wind_targets_need_wind(self):
        _, excluded = rank_targets(cond(wind="calm", wind_mph=2, phase="prespawn", water_temp_f=55), Evidence())
        self.assertIn("wind-blown banks", excluded)

    def test_the_anglers_lure_is_kept_and_a_weak_fit_is_flagged_not_replaced(self):
        s = select_strategy(cond(), window=window(4), user_primary="lipless_crankbait")
        self.assertEqual(s["primary"]["lure"], "lipless crankbait")       # app id -> knowledge-base name
        self.assertNotEqual(s["secondary"]["lure"], "lipless crankbait")
        fits = kb.lures()["lipless crankbait"].get("targets") or []
        if not any(t["target"] in fits for t in s["targets"]):
            self.assertTrue(s["notes"])
        s2 = select_strategy(cond(), window=window(4), user_primary="lipless_crankbait", user_pivot="ned_rig")
        self.assertEqual((s2["primary"]["lure"], s2["secondary"]["lure"]), ("lipless crankbait", "ned rig"))

    def test_timeline_stays_inside_the_window(self):
        for h in (1.5, 4, 10):
            w = window(h, start=(7, 0))
            s = select_strategy(cond(), window=w)
            times = [datetime.fromisoformat(x["at"]) for x in s["timeline"]]
            self.assertEqual(times[0], w.start)
            self.assertEqual(times[-1], w.end)
            self.assertTrue(all(w.start <= t <= w.end for t in times))
            self.assertEqual(times, sorted(times))
        short = select_strategy(cond(), window=window(1.5, start=(16, 0)))["timeline"]
        self.assertEqual([x["label"] for x in short], ["4:00 PM", "4:35 PM", "5:10 PM", "5:30 PM"])

    def test_limited_travel_trims_a_target_on_longer_trips(self):
        self.assertEqual(len(select_strategy(cond(), window=window(4), limited_travel=True)["targets"]), 2)
        self.assertEqual(len(select_strategy(cond(), window=window(1.5), limited_travel=True)["targets"]), 2)

    def test_reversed_window_is_rejected(self):
        s = datetime(2026, 12, 28, 9, 0, tzinfo=EST)
        with self.assertRaises(ValueError):
            select_strategy(cond(), window=Window(s, s - timedelta(hours=1)))

    def test_bank_access_respects_reachable_targets(self):
        s = select_strategy(cond(access="bank"), window=window(3), allowed_targets=["riprap", "laydowns", "docks", "shaded banks"])
        self.assertTrue(all(t["target"] in ("riprap", "laydowns", "docks", "shaded banks") for t in s["targets"]))


if __name__ == "__main__":
    unittest.main()


class StrategyRouteTests(unittest.TestCase):
    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("DATABASE_URL", "FREE_MODE")}
        os.environ["DATABASE_URL"] = ""
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        from app.services import weather
        self.weather = weather
        self._orig = weather.get_weather_snapshot

        async def fake(lat, lon):
            return {"temp_f": 48, "sky_condition": "Clouds", "cloud_pct": 80, "wind_mph": 9, "pressure_mb": 1016,
                    "pressure_trend": "Stable", "temp_trend": "Stable", "estimated_water_temp_f": 45, "timezone_offset": -18000}
        weather.get_weather_snapshot = fake
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "weather"):
            self.weather.get_weather_snapshot = self._orig
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def get(self, **kw):
        return self.client.get("/mobile-auth/plan-strategy", params={"lat": 33.66, "lon": -83.6, "email": "a@example.com", **kw})

    def test_pro_preview_with_window_kayak_and_clarity(self):
        os.environ["FREE_MODE"] = "true"
        r = self.get(start="2026-12-28T16:00:00-05:00", end="2026-12-28T17:30:00-05:00", access="kayak", clarity="muddy",
                     primary="lipless_crankbait")
        self.assertEqual(r.status_code, 200, r.text)
        d = r.json()
        self.assertEqual(d["window"]["minutes"], 90)
        self.assertEqual(d["conditions"]["clarity"], "muddy")
        self.assertEqual(d["clarity_source"], "you chose it")
        self.assertTrue(d["limited_travel"])
        self.assertEqual(d["primary"]["lure"], "lipless crankbait")
        self.assertEqual(d["timeline"][-1]["label"], "5:30 PM")

    def test_free_is_refused_and_bad_input_is_explained(self):
        os.environ["FREE_MODE"] = "false"
        self.assertEqual(self.get().status_code, 403)
        os.environ["FREE_MODE"] = "true"
        self.assertEqual(self.get(access="canoe").status_code, 400)
        self.assertEqual(self.get(start="2026-12-28T10:00:00-05:00", end="2026-12-28T09:00:00-05:00").status_code, 400)


class StrategyNoteTests(unittest.TestCase):
    def test_note_locks_targets_window_and_honesty(self):
        from app.engine.strategy import strategy_note
        s = select_strategy(cond(), window=window(1.5, start=(16, 0)), limited_travel=True)
        note = strategy_note(s)
        self.assertIn("No mapped targets yet. Here's what to look for.", note)
        self.assertIn("4:00 PM–5:30 PM (90 min)", note)
        self.assertIn("no advice for any time after 5:30 PM", note)
        self.assertIn("kayak", note)
        self.assertIn("not a forecast", note)
        ev = Evidence(waypoints=[{"id": "1", "name": "Rock point", "category": "rock", "tags": ["point"]}])
        note2 = strategy_note(select_strategy(cond(), window=window(1.5), evidence=ev))
        self.assertIn("saved waypoint 'Rock point'", note2)
        self.assertNotIn("No mapped targets yet", note2)


class ProgressionTests(unittest.TestCase):
    def test_timeline_lines_are_labelled_by_the_windows_checkpoints(self):
        from app.engine.strategy import progression_labels
        self.assertEqual(progression_labels(select_strategy(cond(), window=window(1.5, start=(7, 0)))), ["7:00 AM", "7:35 AM", "8:10 AM"])
        labels = progression_labels(select_strategy(cond(), window=window(10, start=(7, 0))))
        self.assertEqual(labels[0], "7:00 AM")
        self.assertEqual(len(labels), 3)

    def test_validation_accepts_window_labels_instead_of_morning_midday_evening(self):
        from app.services.llm_plan_service import validate_llm_plan
        plan = {"day_progression": ["7:00 AM: start", "7:35 AM: check", "8:10 AM: finish"]}
        _, errs = validate_llm_plan(plan, window_labels=["7:00 AM", "7:35 AM", "8:10 AM"])
        self.assertFalse([e for e in errs if "day_progression" in e])
        _, errs = validate_llm_plan(plan)
        self.assertTrue([e for e in errs if "Morning" in e])
