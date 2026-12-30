"""Generic lure names in text anglers see (Dec 30 2026)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.services.display_names import generic_text, scrub_plan_text  # noqa: E402


class DisplayNameTests(unittest.TestCase):
    def test_prose_uses_the_generic_name(self):
        self.assertEqual(generic_text("Work a Whopper Plopper over grass."), "Work a plopping bait over grass.")
        self.assertEqual(generic_text("whopper-ploppers call fish up"), "plopping baits call fish up")
        self.assertEqual(generic_text("A buzzbait works too."), "A buzzbait works too.")

    def test_identifiers_stay_internal(self):
        plan = {"primary": {"base_lure": "whopper plopper", "why_this_works": "The whopper plopper thumps.",
                            "work_it": ["Points: burn the Whopper Plopper."]},
                "strategy": {"timeline": [{"lure": "whopper plopper", "label": "7:00 AM"}]},
                "day_progression": ["7:00 AM: start with the whopper plopper"]}
        out = scrub_plan_text(plan)
        self.assertEqual(out["primary"]["base_lure"], "whopper plopper")                 # key for the engine and app
        self.assertEqual(out["strategy"]["timeline"][0]["lure"], "whopper plopper")
        self.assertEqual(out["primary"]["why_this_works"], "The plopping bait thumps.")
        self.assertEqual(out["primary"]["work_it"][0], "Points: burn the plopping bait.")
        self.assertEqual(out["day_progression"][0], "7:00 AM: start with the plopping bait")

    def test_quick_pick_label(self):
        from app.engine.quick_picks import PROPER
        self.assertEqual(PROPER["whopper plopper"], "Plopping bait")


if __name__ == "__main__":
    unittest.main()
