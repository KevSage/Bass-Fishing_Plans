"""POST /plan/generate with a fishing window (Clarity 2.0 plan builder). The plan writer is stubbed."""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

ME = "angler@example.com"


class PlanWindowRouteTests(unittest.TestCase):
    def setUp(self):
        os.environ.setdefault("DATABASE_URL", "")
        os.environ.setdefault("JWT_SECRET", "test-secret-for-unit-tests")
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.skipTest(f"app.main not importable here: {e}")
        self.main = main
        self.saved, self.calls, self.history = {}, [], []
        tz = timezone(timedelta(hours=-5))
        now = datetime.now(tz).replace(minute=0, second=0, microsecond=0)
        self.start = now + timedelta(hours=2)
        hourly = [{"t": int((now + timedelta(hours=i)).timestamp()), "temp": 50, "feels": 48, "wind": 12, "gust": 18,
                   "rain_mm": None, "pressure_mb": 1015, "clouds": 90, "description": "Clouds"} for i in range(48)]

        async def fake_weather(lat, lon):
            return {"temp_f": 40, "temp_high": 52, "temp_low": 35, "wind_mph": 3, "cloud_cover": "clear", "sky_condition": "Clear",
                    "humidity": 60, "pressure_mb": 1021, "pressure_trend": "Stable", "uv_index": 1, "precipitation_1h": 0,
                    "has_recent_rain": False, "moon_phase": "0.5", "moon_illumination": 0.5, "is_major_period": False,
                    "estimated_water_temp_f": 47, "timezone_offset": -18000, "hourly_series": hourly, "daily_forecast": []}

        async def fake_generate(**kw):
            self.calls.append(kw)
            return {"primary": {}, "secondary": {}}

        def fake_add(**kw):
            self.history.append(kw)
            return "plan_hist_1"

        self.patches = [
            (main, "get_weather_snapshot", fake_weather), (main, "generate_llm_plan_with_retries", fake_generate),
            (main, "enrich_member_plan", lambda plan, weather, phase: plan),
            (main, "get_recent_lures", lambda *a, **k: {"primary": [], "secondary": [], "context": None}),
            (main.plan_links, "save_plan", lambda **kw: "tok123"), (main.plan_history_store, "add_plan", fake_add),
            (main.rate_limits, "is_within_daily_limit", lambda *a, **k: True), (main.rate_limits, "increment_daily_count", lambda *a, **k: None),
            (main, "FREE_MODE", True),
        ]
        self.orig = [(o, n, getattr(o, n)) for o, n, _ in self.patches]
        for o, n, v in self.patches:
            setattr(o, n, v)
        from app.services import session_tokens
        self.auth = {"Authorization": f"Bearer {session_tokens.issue('user_1', ME)}"}
        self.client = TestClient(main.app)

    def tearDown(self):
        for o, n, v in getattr(self, "orig", []):
            setattr(o, n, v)

    def post(self, **kw):
        body = {"email": ME, "latitude": 33.66, "longitude": -83.6, "location_name": "Fox Lake", **kw}
        return self.client.post("/plan/generate", json=body, headers=self.auth)

    def test_window_plans_on_its_forecast_and_saves_the_trip(self):
        r = self.post(planned_start=self.start.isoformat(), planned_end=(self.start + timedelta(hours=4)).isoformat(),
                      access_type="kayak", clarity="stained", mode="lures", user_primary_lure="jerkbait")
        self.assertEqual(r.status_code, 200, r.text)
        kw = self.calls[0]
        self.assertEqual(kw["weather"]["wind_mph"], 12)                    # the window's forecast, not 3 mph now
        self.assertEqual(kw["weather"]["forecast_window"]["basis"], "hourly forecast")
        self.assertEqual(kw["access_type"], "boat")                        # kayak fishes by boat rules...
        self.assertTrue(kw["strategy_inputs"]["limited_travel"])           # ...with limited travel
        self.assertEqual(kw["strategy_inputs"]["clarity"], "stained")
        self.assertEqual(kw["strategy_inputs"]["window"].minutes, 240)
        h = self.history[0]
        self.assertEqual(h["inputs"], {"access": "kayak", "clarity": "stained", "mode": "lures", "primary": "jerkbait", "pivot": None,
                                       "result": {"primary": None, "pivot": None, "target": None}})
        self.assertTrue(h["planned_start"].startswith(self.start.isoformat()[:16]))
        plan = r.json()["plan"]
        self.assertEqual(plan["conditions"]["access_type"], "kayak")
        self.assertTrue(plan["conditions"]["water_temp_is_today"])

    def test_without_a_window_nothing_changes(self):
        r = self.post()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(self.calls[0]["strategy_inputs"])
        self.assertEqual(self.calls[0]["weather"]["wind_mph"], 3)
        self.assertEqual(self.history[0]["inputs"]["mode"], "recommended")      # the list still learns the lures
        self.assertIsNone(self.history[0]["planned_start"])

    def test_the_list_learns_the_lead_target(self):
        async def with_targets(**kw):
            self.calls.append(kw)
            return {"primary": {"base_lure": "jig", "targets": ["laydowns", "docks"]}, "secondary": {},
                    "strategy": {"targets": [{"target": "channel swings"}]}}
        self.main.generate_llm_plan_with_retries = with_targets
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual(self.history[0]["inputs"]["result"]["target"], "channel swings")   # the strategy's lead
        async def no_strategy(**kw):
            return {"primary": {"targets": ["laydowns"]}, "secondary": {}}
        self.main.generate_llm_plan_with_retries = no_strategy
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual(self.history[1]["inputs"]["result"]["target"], "laydowns")          # else the pattern's first

    def test_bad_windows_and_inputs_are_explained(self):
        e = self.start + timedelta(hours=1)
        self.assertEqual(self.post(planned_start=e.isoformat(), planned_end=self.start.isoformat()).status_code, 400)
        self.assertEqual(self.post(planned_start="tomorrow", planned_end="later").status_code, 400)
        far = self.start + timedelta(days=12)
        r = self.post(planned_start=far.isoformat(), planned_end=(far + timedelta(hours=2)).isoformat())
        self.assertEqual(r.status_code, 400)
        self.assertIn("forecast", r.json()["detail"])
        self.assertEqual(self.post(access_type="canoe").status_code, 400)
        self.assertEqual(self.post(clarity="green").status_code, 400)
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
