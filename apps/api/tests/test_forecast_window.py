"""Plans use the forecast for the fishing window (services/forecast_window.py)."""

import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.forecast_window import OutsideForecast, weather_for_window  # noqa: E402

EST = timezone(timedelta(hours=-5))
NOW = datetime(2026, 12, 28, 18, 0, tzinfo=EST)


def snapshot():
    base = int(NOW.timestamp())
    hourly = []
    for i in range(48):                                  # 6 PM today .. 5 PM day after tomorrow
        hourly.append({"t": base + i * 3600, "temp": 40 + (i % 24 > 12) * 10, "feels": 38, "wind": 5 + (i // 12),
                       "gust": 10 + i % 5, "rain_mm": 1.2 if i == 15 else None, "pressure_mb": 1020 - i * 0.3,
                       "clouds": 80, "description": "Clouds"})
    daily = []
    for d in range(8):
        noon = datetime(2026, 12, 28 + d if 28 + d <= 31 else d - 3, 12, 0, tzinfo=EST) if 28 + d <= 31 else \
            datetime(2027, 1, d - 3, 12, 0, tzinfo=EST)
        daily.append({"t": int(noon.timestamp()), "low": 30 + d, "high": 45 + d * 2, "wind": 6 + d, "gust": 12,
                      "pressure_mb": 1020 - d * 2, "clouds": 50, "description": "Clear", "rain_mm": None,
                      "sunrise": "7:41 AM", "sunset": "5:36 PM"})
    return {"temp_f": 44, "wind_mph": 4, "pressure_mb": 1020, "pressure_trend": "Stable", "sky_condition": "Clear",
            "estimated_water_temp_f": 45, "timezone_offset": -18000, "hourly_series": hourly, "daily_forecast": daily}


class ForecastWindowTests(unittest.TestCase):
    def test_tomorrow_morning_uses_the_hours_inside_the_window(self):
        s = datetime(2026, 12, 29, 7, 0, tzinfo=EST)
        w = weather_for_window(snapshot(), s, s + timedelta(hours=4), now=NOW)
        self.assertEqual(w["forecast_window"]["basis"], "hourly forecast")
        self.assertEqual(w["forecast_window"]["hours"], 5)                # 7, 8, 9, 10, 11
        self.assertEqual(w["precipitation_1h"], 1.2)                      # 9 AM rain is inside
        self.assertEqual(w["pressure_trend"], "Falling")                  # 1020 now -> ~1015 by 11 AM
        self.assertEqual(w["estimated_water_temp_f"], 45)                 # never forecast
        self.assertTrue(w["water_temp_is_today"])
        self.assertNotEqual(w["wind_mph"], 4)                             # not "now"

    def test_later_days_use_that_days_forecast(self):
        s = datetime(2027, 1, 2, 7, 0, tzinfo=EST)
        w = weather_for_window(snapshot(), s, s + timedelta(hours=4), now=NOW)
        self.assertEqual(w["forecast_window"]["basis"], "daily forecast")
        self.assertEqual((w["temp_low"], w["temp_high"]), (35, 55))
        self.assertEqual(w["sunsetTime"], "5:36 PM")

    def test_refuses_what_it_cant_honestly_cover(self):
        snap = snapshot()
        with self.assertRaises(OutsideForecast):                          # reversed
            weather_for_window(snap, NOW + timedelta(hours=3), NOW + timedelta(hours=1), now=NOW)
        with self.assertRaises(OutsideForecast):                          # already over
            weather_for_window(snap, NOW - timedelta(hours=5), NOW - timedelta(hours=1), now=NOW)
        with self.assertRaises(OutsideForecast):                          # beyond 7 days
            s = NOW + timedelta(days=10)
            weather_for_window(snap, s, s + timedelta(hours=2), now=NOW)


if __name__ == "__main__":
    unittest.main()
