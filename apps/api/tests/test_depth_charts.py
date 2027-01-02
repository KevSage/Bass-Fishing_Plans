import asyncio
import gzip
import unittest
from array import array
from unittest import mock

from app.services import depth_maps as dm

HLC = "hard-labor-creek-reservoir-ga"


def bed_ft(lake):
    raw = array("H", gzip.decompress(open(dm.grid_path(lake["id"]), "rb").read()))
    return raw, [(v / lake["elev_scale"] + lake["elev_offset_m"]) * 3.28084 for v in raw if v != 65535]


class DepthCharts(unittest.TestCase):
    def test_every_grid_matches_its_entry(self):
        for lake in dm.LAKES.values():
            raw, bed = bed_ft(lake)
            self.assertEqual(len(raw), lake["width"] * lake["height"], lake["id"])
            deepest = lake["survey_level_ft"] - min(bed)
            self.assertTrue(20 < deepest < 200, (lake["id"], deepest))

    def test_hard_labor_matches_the_published_lake(self):
        lake = dm.LAKES[HLC]
        _, bed = bed_ft(lake)
        self.assertAlmostEqual(700 - min(bed), 82.7, delta=0.3)               # published: 82 ft at the dam
        self.assertAlmostEqual(len(bed) * 16 / 4046.86, 1276, delta=5)        # published: 1,370 acres

    def test_no_gauge_means_full_pool_and_no_request(self):
        with mock.patch.object(dm.httpx, "AsyncClient", side_effect=AssertionError("asked for a gauge")):
            lv = asyncio.run(dm.current_level(HLC))
        self.assertEqual((lv["level_ft"], lv["source"], lv["observed_at"]), (700.0, "survey", None))
        self.assertEqual(dm.public(dm.LAKES[HLC])["level_basis"], "full_pool")

    def test_the_state_park_lake_is_outside_the_reservoir(self):
        w, s, e, n = dm.LAKES[HLC]["bbox"]
        park_w, park_n = -83.5977, 33.6564                                    # Hard Labor Creek Lake's box
        self.assertTrue(park_w > e and park_n < s)


if __name__ == "__main__":
    unittest.main()
