"""GET /version reports the deployed commit (Dec 30 2026)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


class VersionEndpointTests(unittest.TestCase):
    def setUp(self):
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:  # pragma: no cover
            self.skipTest(f"app.main not importable here: {e}")
        self.client = TestClient(main.app)
        self.saved = {k: os.environ.get(k) for k in ("RENDER_GIT_COMMIT", "RENDER_GIT_BRANCH", "ENGINE_TARGETS")}

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_reports_render_commit_and_flags(self):
        os.environ["RENDER_GIT_COMMIT"] = "b61801355a2f0c9e8d7b6a5f4e3d2c1b0a998877"
        os.environ["RENDER_GIT_BRANCH"] = "main"
        os.environ["ENGINE_TARGETS"] = "1"
        r = self.client.get("/version")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(d["commit"], "b61801355a2f")
        self.assertEqual(d["branch"], "main")
        self.assertTrue(d["engine_targets"])
        self.assertTrue(d["started_at"])
        self.assertEqual(set(d), {"commit", "branch", "started_at", "engine_targets"})   # nothing else exposed

    def test_local_run_has_no_commit(self):
        for k in ("RENDER_GIT_COMMIT", "RENDER_GIT_BRANCH", "ENGINE_TARGETS"):
            os.environ.pop(k, None)
        d = self.client.get("/version").json()
        self.assertIsNone(d["commit"])
        self.assertFalse(d["engine_targets"])
        self.assertEqual(self.client.head("/version").status_code, 200)


if __name__ == "__main__":
    unittest.main()
