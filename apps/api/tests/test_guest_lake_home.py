"""GET /guest/lake-home: today's free answer without an account, and its request limit."""

import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.routes import quick_picks as qp  # noqa: E402
from app.services.guest_limit import GuestLimit  # noqa: E402

WEATHER = {"temp_f": 58, "sky_condition": "Clouds", "cloud_pct": 60, "wind_mph": 6, "pressure_mb": 1019,
           "pressure_trend": "Stable", "temp_trend": "Stable", "estimated_water_temp_f": 51, "timezone_offset": -18000,
           "hourly_series": [{"time": "1 PM"}], "daily_forecast": [{"date": "2027-01-03"}]}
AT = "lat=34.2&lon=-83.95"

app = FastAPI()
app.include_router(qp.router)


class GuestLakeHomeTests(unittest.TestCase):
    def setUp(self):
        qp.guest_limit = GuestLimit()
        self.c = TestClient(app)
        p = patch("app.services.weather.get_weather_snapshot", AsyncMock(return_value=dict(WEATHER)))
        self.weather = p.start()
        self.addCleanup(p.stop)

    def test_answers_without_an_account_and_never_with_pro_detail(self):
        r = self.c.get(f"/guest/lake-home?{AT}&access=bank&lake_key=gnis:1&lake_name=Lanier")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertTrue(d["picks"])
        self.assertEqual(d["weather"]["temp_f"], 58)
        self.assertTrue(d["activity"]["meaning"])
        self.assertNotIn("factors", d["activity"])
        self.assertTrue(d["hourly_locked"])
        self.assertNotIn("hourly", d)

    def test_a_claimed_account_changes_nothing(self):
        with patch("app.services.entitlements.is_pro", return_value=True) as pro:
            d = self.c.get(f"/guest/lake-home?{AT}&email=someone@example.com").json()
        self.assertTrue(d["hourly_locked"])
        pro.assert_not_called()

    def test_the_account_route_still_needs_an_account(self):
        self.assertEqual(self.c.get(f"/mobile-auth/lake-home?{AT}").status_code, 401)

    def test_kayak_gets_the_boat_picks(self):
        get = lambda a: self.c.get(f"/guest/lake-home?{AT}&access={a}").json()  # noqa: E731
        boat, kayak = get("boat"), get("kayak")
        self.assertEqual(kayak["access"], "kayak")
        self.assertEqual([p["lure_id"] for p in kayak["picks"]], [p["lure_id"] for p in boat["picks"]])

    def test_unknown_access_is_refused(self):
        self.assertEqual(self.c.get(f"/guest/lake-home?{AT}&access=plane").status_code, 400)

    def test_weather_down_is_503(self):
        self.weather.side_effect = RuntimeError("down")
        self.assertEqual(self.c.get(f"/guest/lake-home?{AT}").status_code, 503)

    def test_limit_is_per_address(self):
        qp.guest_limit = GuestLimit(per_address=2, total=100)
        a, b = {"cf-connecting-ip": "1.1.1.1"}, {"cf-connecting-ip": "2.2.2.2"}
        codes = [self.c.get(f"/guest/lake-home?{AT}", headers=a).status_code for _ in range(3)]
        self.assertEqual(codes, [200, 200, 429])
        self.assertEqual(self.c.get(f"/guest/lake-home?{AT}", headers=b).status_code, 200)

    def test_a_made_up_forwarding_header_does_not_dodge_the_limit(self):
        qp.guest_limit = GuestLimit(per_address=1, total=100)
        codes = [self.c.get(f"/guest/lake-home?{AT}", headers={"x-forwarded-for": f"9.9.9.{i}"}).status_code for i in range(2)]
        self.assertEqual(codes, [200, 429])

    def test_all_guests_together_are_bounded(self):
        qp.guest_limit = GuestLimit(per_address=100, total=2)
        codes = [self.c.get(f"/guest/lake-home?{AT}", headers={"cf-connecting-ip": f"3.3.3.{i}"}).status_code for i in range(3)]
        self.assertEqual(codes, [200, 200, 429])


if __name__ == "__main__":
    unittest.main()
