"""Headline fields for the plan page (Dec 30 2026)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services.plan_fields import clean_cadence, clean_cue, clean_signal, tidy_plan_fields  # noqa: E402


class PlanFieldTests(unittest.TestCase):
    def test_cadence(self):
        self.assertEqual(clean_cadence("twitch, twitch, pause"), "Twitch, twitch, pause.")
        self.assertEqual(clean_cadence("Hold it still."), "Hold it still.")
        self.assertIsNone(clean_cadence("Start with a twitch-twitch-pause cadence, focusing on the edges where bass hold"))
        self.assertIsNone(clean_cadence(""))
        self.assertIsNone(clean_cadence(None))

    def test_cue_and_signal(self):
        self.assertEqual(clean_cue("cast past the point and pause over the first drop"), "Cast past the point and pause over the first drop.")
        self.assertIsNone(clean_cue("word " * 30))
        self.assertEqual(clean_signal("If they follow but won't commit."), "if they follow but won't commit")
        self.assertIsNone(clean_signal("switch"))
        self.assertIsNone(clean_signal(""))

    def test_tidy_keeps_good_fields_and_drops_bad(self):
        plan = {"primary": {"first_cast": {"cadence": "Twitch, twitch, pause", "cue": "Cast past the point."}, "switch_signal": "nope here"},
                "secondary": {"first_cast": {"cadence": "a much too long cadence that goes on and on forever", "cue": "x"},
                              "switch_signal": "If they follow but won't commit"}}
        out = tidy_plan_fields(plan)
        self.assertEqual(out["primary"]["first_cast"], {"cadence": "Twitch, twitch, pause.", "cue": "Cast past the point."})
        self.assertNotIn("switch_signal", out["primary"])            # only the pivot has one
        self.assertNotIn("first_cast", out["secondary"])             # bad cadence: the page shows the sentence
        self.assertEqual(out["secondary"]["switch_signal"], "if they follow but won't commit")


if __name__ == "__main__":
    unittest.main()
