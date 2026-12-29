"""Activity outlook (engine/activity.py) and GET /mobile-auth/lake-home."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.engine.activity import activity, label_for  # noqa: E402
from app.engine.conditions import derive  # noqa: E402


def w(**kw):
    base = {"temp_f": 68, "sky_condition": "partly cloudy", "cloud_pct": 50, "wind_mph": 4, "pressure_mb": 1015,
            "pressure_trend": "Stable", "temp_trend": "Stable", "water_temp_f": 64}
    base.update(kw)
    return base


def score(weather, phase="prespawn"):
    return activity(weather, derive(weather, phase))


class ActivityTests(unittest.TestCase):
    def test_tiers(self):
        self.assertEqual([label_for(s) for s in (1, 2, 3, 5, 6, 7, 9, 10)],
                         ["Defensive", "Defensive", "Selective", "Opportunistic", "Opportunistic", "Active",
                          "Aggressive", "Aggressive"])

    def test_average_day_is_opportunistic(self):
        a = score(w())
        self.assertEqual(a["label"], "Opportunistic")
        self.assertIn("Not measured", a["basis"])

    def test_prefront_overcast_wind_is_active_or_better(self):
        a = score(w(pressure_trend="Falling Fast (Front Approaching)", cloud_pct=90, sky_condition="overcast clouds",
                    wind_mph=12))
        self.assertIn(a["label"], ("Active", "Aggressive"))
        self.assertTrue(a["summary"].startswith(a["label"] + " · pressure falling fast"))

    def test_bluebird_post_front_is_defensive_or_selective(self):
        a = score(w(pressure_trend="Rising Fast (Post-Frontal)", pressure_mb=1030, cloud_pct=0, sky_condition="clear sky",
                    wind_mph=2, temp_trend="Cooling Rapidly"))
        self.assertIn(a["label"], ("Defensive", "Selective"))

    def test_cold_water_tops_out_at_opportunistic_even_when_warming(self):
        hot = dict(pressure_trend="Falling Fast (Front Approaching)", cloud_pct=90, sky_condition="overcast clouds",
                   wind_mph=12, water_temp_f=45)
        self.assertEqual(score(w(**hot), "winter")["label"], "Opportunistic")
        self.assertEqual(score(w(**hot, temp_trend="Warming Rapidly"), "winter")["label"], "Opportunistic")   # Kevin, Dec 28
        self.assertLessEqual(score(w(**hot, temp_trend="Cooling Rapidly"), "winter")["score"], 4)
        self.assertEqual(score(w(**hot, temp_trend="Warming Rapidly"), "prespawn")["label"], "Opportunistic")  # 45°F in spring too
        self.assertIn(score(w(**{**hot, "water_temp_f": 62}, temp_trend="Warming Rapidly"), "prespawn")["label"], ("Active", "Aggressive"))

    def test_same_conditions_same_answer(self):
        self.assertEqual(score(w(wind_mph=9)), score(w(wind_mph=9)))


class EndpointTests(unittest.TestCase):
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
            return w(pressure_trend="Falling", water_temp_source={"type": "usgs", "site_name": "Gauge"},
                     hourly_forecast=[{"time": "2:00 PM", "temp": 44, "description": "Clouds", "wind": 9, "pop": 10}])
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

    def get(self):
        return self.client.get("/mobile-auth/lake-home", params={"lat": 33.66, "lon": -83.6, "email": "a@example.com",
                                                                 "lake_key": "cat:x"})

    def test_free_gets_label_not_factors(self):
        os.environ["FREE_MODE"] = "false"
        d = self.get().json()
        self.assertIn("label", d["activity"])
        self.assertNotIn("factors", d["activity"])
        self.assertTrue(d["activity"]["factors_locked"])
        self.assertEqual(len(d["picks"]), 3)
        self.assertEqual(d["weather"]["water_temp_source"]["type"], "usgs")
        self.assertNotIn("hourly", d)
        self.assertTrue(d["hourly_locked"])

    def test_pro_gets_factors(self):
        os.environ["FREE_MODE"] = "true"
        d = self.get().json()
        self.assertTrue(d["activity"]["factors"])
        self.assertEqual(d["hourly"][0]["temp"], 44)


if __name__ == "__main__":
    unittest.main()


class DailyOutlookTests(unittest.TestCase):
    def test_each_future_day_gets_an_estimate_from_its_change_since_the_day_before(self):
        from app.engine.activity import daily_outlook
        base = 1798480800          # Dec 28 2026, noon UTC
        daily = [{"t": base, "low": 38, "high": 50, "pressure_mb": 1020, "wind": 6, "clouds": 40, "description": "Clouds"},
                 {"t": base + 86400, "low": 42, "high": 58, "pressure_mb": 1012, "wind": 10, "clouds": 80, "description": "Clouds"},
                 {"t": base + 2 * 86400, "low": 30, "high": 41, "pressure_mb": 1030, "wind": 14, "clouds": 10, "description": "Clear"}]
        out = daily_outlook(daily, 33.66, -83.6, -18000)
        self.assertEqual([d["date"] for d in out], ["2026-12-28", "2026-12-29", "2026-12-30"])
        self.assertNotIn("activity", out[0])                  # today comes from the live outlook
        self.assertIn(out[1]["activity"]["label"], ("Defensive", "Selective", "Opportunistic", "Active", "Aggressive"))
        self.assertGreater(out[1]["activity"]["score"], out[2]["activity"]["score"])   # falling+warming beats a hard post-front
        self.assertIn("Not measured", out[1]["activity"]["basis"])
