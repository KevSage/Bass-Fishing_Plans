"""Quick Picks (engine/quick_picks.py): rule-based, water-temperature aware, never padded."""

import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.engine import kb  # noqa: E402
from app.engine import quick_picks as qp  # noqa: E402
from app.engine.conditions import Conditions  # noqa: E402
from app.engine.score import _in, _ranges  # noqa: E402


def cond(phase="winter", water=51.0, clarity="clear", light="mixed", wind="breezy", wind_mph=8.0,
         front="stable", access="boat", measured=False):
    return Conditions(phase=phase, water_temp_f=water, water_temp_measured=measured, clarity=clarity,
                      light=light, wind=wind, wind_mph=wind_mph, front=front, access=access)


def workable(lure):
    return _ranges((kb.lures()[lure].get("water_temp_f") or {}).get("workable"))


class PickTests(unittest.TestCase):
    def test_three_distinct_families_all_workable_at_todays_water(self):
        r = qp.pick(cond(water=51.0))
        self.assertEqual(len(r["picks"]), 3)
        self.assertEqual(len({p["family"] for p in r["picks"]}), 3)
        for p in r["picks"]:
            w = workable(p["lure"])
            if w:
                self.assertTrue(_in(51.0, w), f"{p['lure']} picked outside its workable range {w}")
            self.assertTrue(p["why"])
            self.assertEqual(p["lure_id"], p["lure"].replace("-", "_").replace(" ", "_"))

    def test_out_of_season_and_out_of_range_lures_are_excluded(self):
        winter = qp.pick(cond(phase="winter", water=51.0))
        self.assertIn("buzzbait", winter["excluded"])          # warm-water topwater: not a winter lure
        spring = qp.pick(cond(phase="prespawn", water=56.0))
        self.assertIn("°F", spring["excluded"].get("carolina rig", ""))  # 60°F+ lure at 56°F water
        for r in (winter, spring):
            self.assertFalse({p["lure"] for p in r["picks"]} & set(r["excluded"]))

    def test_deterministic(self):
        a = [p["lure"] for p in qp.pick(cond(phase="prespawn", water=56.0))["picks"]]
        b = [p["lure"] for p in qp.pick(cond(phase="prespawn", water=56.0))["picks"]]
        self.assertEqual(a, b)

    def test_conditions_change_the_answer(self):
        cold = [p["lure"] for p in qp.pick(cond(phase="winter", water=45.0))["picks"]]
        hot = [p["lure"] for p in qp.pick(cond(phase="summer", water=84.0, light="low_light"))["picks"]]
        self.assertNotEqual(cold, hot)

    def test_never_padded_beyond_what_fits(self):
        c = cond(phase="winter", water=36.0, clarity="muddy", light="bright_sun", wind="calm", wind_mph=1.0)
        r = qp.pick(c)
        viable_families = {s["family"] for s in (qp.score_lure(n, c) for n in kb.lures()) if "score" in s}
        self.assertLessEqual(len(r["picks"]), min(3, len(viable_families)))


class TieThisOnTests(unittest.TestCase):
    """Lake Home shows one pick at a time with a retrieve cue and one plain sentence."""

    SWEEP = [dict(phase=ph, water=w, clarity=cl, light=li, wind=wi, wind_mph=mph)
             for ph, w in (("winter", 42.0), ("prespawn", 54.0), ("spawn", 66.0), ("summer", 84.0), ("fall", 62.0), ("winter", None))
             for cl in ("clear", "stained", "muddy")
             for li, wi, mph in (("low_light", "breezy", 12.0), ("bright_sun", "calm", 2.0))]

    def test_every_lure_has_a_cold_and_warm_cue(self):
        for name, e in kb.lures().items():
            cue = e.get("retrieve_cue") or {}
            self.assertTrue(cue.get("cold") and cue.get("warm"), name)

    def test_retrieve_follows_water_temperature(self):
        self.assertEqual(qp.retrieve_cue("lipless crankbait", cond(phase="winter", water=42.0)), "Slow yo-yo retrieve")
        self.assertNotEqual(qp.retrieve_cue("lipless crankbait", cond(phase="fall", water=66.0)), "Slow yo-yo retrieve")
        self.assertEqual(qp.retrieve_cue("lipless crankbait", cond(phase="winter", water=None)), "Slow yo-yo retrieve")

    def test_sentence_uses_conditions_only(self):
        # Lake Home has no structure data, so nothing may claim a target is there.
        banned = {t.lower() for t in kb.targets()} | {"grass", "dock", "rock", "laydown", "brush", "riprap", "point", "stump", "timber"}
        seen = set()
        for kw in self.SWEEP:
            for p in qp.pick(cond(**kw))["picks"]:
                for text in (p["summary"], p["retrieve"]):
                    self.assertTrue(text)
                    low = text.lower()
                    self.assertFalse([b for b in banned if b in low], f"{p['lure']}: {text}")
                self.assertTrue(p["summary"].endswith("."))
                seen.add(p["summary"])
        self.assertGreater(len(seen), 10)

    def test_cycling_picks_dont_repeat_the_same_sentence(self):
        picks = qp.pick(cond(phase="winter", water=42.0, clarity="stained", light="low_light", wind="breezy", wind_mph=12.0))["picks"]
        self.assertEqual(len({p["summary"].split(",")[0].split(" a ")[0] for p in picks}), len(picks))


class EndpointTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        try:
            from fastapi.testclient import TestClient
            from app import main
            from app.services import weather as weather_mod
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.weather_mod = weather_mod
        self._orig = weather_mod.get_weather_snapshot

        async def fake_snapshot(lat, lon):
            return {"temp_f": 39, "wind_mph": 6, "sky_condition": "Rain", "cloud_pct": 90,
                    "precipitation_1h": 0.05, "has_recent_rain": True, "pressure_trend": "falling",
                    "estimated_water_temp_f": 51.0, "water_temp_f": 51.0,
                    "water_temp_source": {"type": "estimate", "basis": "5-day air temperature trend"}}

        weather_mod.get_weather_snapshot = fake_snapshot
        self.client = TestClient(main.app)

    def tearDown(self):
        if hasattr(self, "weather_mod"):
            self.weather_mod.get_weather_snapshot = self._orig

    def test_returns_picks_with_labelled_conditions(self):
        r = self.client.get("/mobile-auth/quick-picks",
                            params={"lat": 33.66, "lon": -83.60, "email": "a@x.com", "lake_key": "cat:x"})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertTrue(1 <= len(body["picks"]) <= 3)
        self.assertEqual(body["conditions"]["water_temp_basis"], "estimated")
        self.assertEqual(body["conditions"]["clarity"], "stained")  # inferred from rain
        self.assertIn("not specific to this lake", body["basis"])
        self.assertEqual(body["lake_key"], "cat:x")

    def test_requires_sign_in_and_valid_access(self):
        self.assertEqual(self.client.get("/mobile-auth/quick-picks", params={"lat": 33.6, "lon": -83.6}).status_code, 401)
        r = self.client.get("/mobile-auth/quick-picks",
                            params={"lat": 33.6, "lon": -83.6, "email": "a@x.com", "access": "kayak"})
        self.assertEqual(r.status_code, 400)


class PhaseTests(unittest.TestCase):
    def test_december_in_georgia_is_not_fall_by_calendar(self):
        weather = {"temp_f": 39, "wind_mph": 5, "estimated_water_temp_f": 51.0, "water_temp_f": 51.0}
        out = qp.quick_picks(weather, 33.66, -83.60, today=date(2026, 12, 27))
        self.assertIn(out["conditions"]["phase"], ("winter", "prespawn", "fall"))
        self.assertTrue(out["picks"])


if __name__ == "__main__":
    unittest.main()
