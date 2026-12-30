"""Light during a fishing window (Dec 30 2026: a 12:15–4:15 AM trip got a daytime plan)."""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services.window_light import light_for_window, parse_clock, window_checkpoints, window_prompt_note  # noqa: E402

EST = timezone(timedelta(hours=-5))


def at(h, m=0, day=30):
    return datetime(2026, 12, day, h, m, tzinfo=EST)


class WindowLightTests(unittest.TestCase):
    def test_parse_clock_handles_noon_and_midnight(self):
        self.assertEqual(parse_clock("12:15 AM"), 15)
        self.assertEqual(parse_clock("12:15 PM"), 12 * 60 + 15)
        self.assertEqual(parse_clock("7:38 AM"), 7 * 60 + 38)
        self.assertEqual(parse_clock("5:35 PM"), 17 * 60 + 35)
        self.assertIsNone(parse_clock("--:--"))

    def test_kevins_midnight_trip_is_dark(self):
        lt = light_for_window(at(0, 15), at(4, 15), "7:38 AM", "5:35 PM")
        self.assertEqual(lt["phase"], "dark")
        self.assertEqual(lt["lit_minutes"], 0)
        self.assertIn("night trip", lt["note"])
        self.assertIn("Never mention the sun", lt["note"])

    def test_afternoon_is_daylight_and_noon_is_pm(self):
        lt = light_for_window(at(12, 15), at(16, 15), "7:38 AM", "5:35 PM")
        self.assertEqual(lt["phase"], "daylight")
        self.assertIn("12:15 PM–4:15 PM", lt["note"])

    def test_dawn_and_dusk_inside_the_window(self):
        dawn = light_for_window(at(6), at(10), "7:38 AM", "5:35 PM")
        self.assertEqual(dawn["phase"], "dawn")
        self.assertIn("sunrise at 7:38 AM", dawn["note"])
        dusk = light_for_window(at(16), at(20), "7:38 AM", "5:35 PM")
        self.assertEqual(dusk["phase"], "dusk")
        self.assertIn("sunset at 5:35 PM", dusk["note"])

    def test_overnight_across_midnight(self):
        lt = light_for_window(at(21), at(9, day=31), "7:38 AM", "5:35 PM")
        self.assertEqual(lt["phase"], "dawn")                      # dark, then sunrise next morning
        self.assertGreater(lt["lit_minutes"], 0)

    def test_unknown_sun_times_say_nothing(self):
        self.assertIsNone(light_for_window(at(0, 15), at(4, 15), "--:--", "--:--"))

    def test_checkpoints_are_inside_the_window_on_the_quarter_hour(self):
        self.assertEqual(window_checkpoints(at(0, 15), at(4, 15)), ["12:15 AM", "2:15 AM", "3:15 AM"])
        self.assertEqual(window_checkpoints(at(12, 15), at(16, 15)), ["12:15 PM", "2:15 PM", "3:15 PM"])
        a, b, c = window_checkpoints(at(7), at(8))
        self.assertEqual((a, b, c), ("7:00 AM", "7:30 AM", "7:45 AM"))

    def test_prompt_note_without_the_engine_gives_window_lines_and_light(self):
        w = {"forecast_window": {"start": at(0, 15).isoformat(), "end": at(4, 15).isoformat()},
             "window_light": light_for_window(at(0, 15), at(4, 15), "7:38 AM", "5:35 PM")}
        note = window_prompt_note(w, engine_has_timeline=False)
        self.assertIn("FISHING WINDOW: 12:15 AM–4:15 AM", note)
        self.assertIn("'12:15 AM:', '2:15 AM:' and '3:15 AM:'", note)
        self.assertIn("night trip", note)
        with_engine = window_prompt_note(w, engine_has_timeline=True)
        self.assertNotIn("FISHING WINDOW", with_engine)              # the engine's own note has it
        self.assertIn("night trip", with_engine)                     # the light is always there
        self.assertEqual(window_prompt_note({}, False), "")


class ForecastWindowLightTests(unittest.TestCase):
    def test_window_weather_carries_the_light(self):
        from app.services.forecast_window import weather_for_window
        base = int(at(0).timestamp())
        hourly = [{"t": base + i * 3600, "temp": 40, "wind": 5, "clouds": 10, "pressure_mb": 1020, "description": "Clear"} for i in range(48)]
        snap = {"timezone_offset": -18000, "hourly_series": hourly, "sunriseTime": "7:38 AM", "sunsetTime": "5:35 PM",
                "daily_forecast": [{"t": base + 12 * 3600, "sunrise": "7:39 AM", "sunset": "5:36 PM", "high": 50, "low": 35}]}
        w = weather_for_window(snap, at(0, 15), at(4, 15), now=at(0, 5))
        self.assertEqual(w["window_light"]["phase"], "dark")
        self.assertEqual(w["window_light"]["sunrise"], "7:39 AM")    # that day's own sunrise


if __name__ == "__main__":
    unittest.main()
