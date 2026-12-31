import unittest

from app.services import catalog_link, water_index


class ManualCatalogLinkTests(unittest.TestCase):
    def test_parkers_lake_links_to_black_shoals(self):
        lakes = [{"name": "Parkers Lake", "state": "GA", "catalog_id": "parkers-lake-ga"},
                 {"name": "Other Lake", "state": "GA", "catalog_id": "other-lake-ga"}]
        out = catalog_link.apply_manual_links(lakes)
        self.assertEqual(out[0]["usgs_gnis_id"], "00320229")
        self.assertNotIn("usgs_gnis_id", out[1])

    def test_an_existing_link_is_never_overwritten(self):
        lakes = [{"name": "Parkers Lake", "catalog_id": "parkers-lake-ga", "usgs_gnis_id": "99999999"}]
        self.assertEqual(catalog_link.apply_manual_links(lakes)[0]["usgs_gnis_id"], "99999999")

    def test_fox_lake_mansfield_links_to_its_official_shoreline(self):
        out = catalog_link.apply_manual_links([{"name": "Fox Lake", "state": "GA", "catalog_id": "fox-lake-ga"}])
        self.assertEqual(out[0]["usgs_gnis_id"], "00336603")

    def test_every_manual_link_is_a_known_id_form(self):
        import re
        for cid, gid in catalog_link.MANUAL_LINKS.items():
            self.assertRegex(cid, r"^[a-z0-9-]+-[a-z]{2}$", cid)
            self.assertTrue(re.fullmatch(r"\d{8}|nid-[A-Z]{2}\d{5}", gid), f"{cid}: {gid}")

    def test_local_names_find_the_lake(self):
        row = water_index.Row({"gnis_id": "00320229", "name": "Black Shoals Reservoir", "kind": "reservoir", "state": "GA",
                               "county": "Rockdale", "lat": 33.74, "lng": -83.94, "acres": 578.0})
        for name in ("Randy Poynter Lake", "Parkers Lake", "Black Shoals Park"):
            self.assertIn(water_index.core(name), row._alts, name)


if __name__ == "__main__":
    unittest.main()
