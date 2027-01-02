"""Free and Pro rules (Kevin, Jan 2 2027): one complete plan free per account, more are Pro."""

import asyncio
import os
import sys
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

ME = "free.angler@example.com"


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {"DATABASE_URL": ""})
        self.env.start()
        self.tmp = tempfile.TemporaryDirectory()
        from app.services.free_plan import FreePlanStore
        self.store = FreePlanStore(os.path.join(self.tmp.name, "f.sqlite3"))

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def test_claim_use_and_get_the_same_plan_back(self):
        self.assertEqual(self.store.status(ME)["state"], "available")
        c = self.store.begin(ME)
        self.assertEqual(self.store.status(ME)["state"], "building")
        self.assertIsNone(self.store.begin(ME.upper()))           # a second tap
        self.store.finish(ME, c, "tok")
        self.assertEqual(self.store.status(ME), {"state": "used", "token": "tok"})
        self.assertIsNone(self.store.begin(ME))
        self.store.release(ME, c)                                  # never gives a used plan back
        self.assertEqual(self.store.status(ME)["state"], "used")

    def test_failed_build_gives_it_back(self):
        self.store.release(ME, self.store.begin(ME))
        self.assertEqual(self.store.status(ME)["state"], "available")
        self.assertTrue(self.store.begin(ME))

    def test_a_build_that_never_reported_lapses(self):
        from app.services import free_plan
        old = self.store.begin(ME)
        with mock.patch.object(free_plan.time, "time", return_value=free_plan.time.time() + free_plan.STALE_S + 5):
            self.assertEqual(self.store.status(ME)["state"], "available")
            new = self.store.begin(ME)
        self.assertTrue(new)
        self.store.release(ME, old)                                # the old build can't undo the new one
        self.assertEqual(self.store._run("SELECT claim FROM free_plans WHERE email = ?", (ME,))[1]["claim"], new)

    def test_only_one_of_many_at_once(self):
        won = []
        ts = [threading.Thread(target=lambda: won.append(self.store.begin(ME))) for _ in range(12)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual(len([w for w in won if w]), 1)


class ProRuleTests(unittest.TestCase):
    def check(self, sub, apple=None):
        from app.services import entitlements, subscribers
        store = SimpleNamespace(get=lambda e: sub, get_apple_subscription_status=lambda e: {"is_member": apple})
        with mock.patch.dict(os.environ, {"FREE_MODE": "false"}), mock.patch.object(subscribers, "SubscriberStore", lambda: store):
            return entitlements.is_pro(ME)

    def test_pro(self):
        S = SimpleNamespace
        self.assertFalse(self.check(None))
        self.assertFalse(self.check(S(active=False, entitlement_source="manual")))
        self.assertTrue(self.check(S(active=True, entitlement_source="manual")))
        self.assertTrue(self.check(S(active=True, entitlement_source="web")))
        self.assertTrue(self.check(S(active=True, entitlement_source="apple"), apple=True))
        self.assertFalse(self.check(S(active=True, entitlement_source="apple"), apple=False))   # expired or refunded


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {"DATABASE_URL": "", "FREE_MODE": "false", "JWT_SECRET": "test-secret-for-unit-tests"})
        self.env.start()
        try:
            from fastapi.testclient import TestClient
            from app import main
        except Exception as e:
            self.env.stop()
            self.skipTest(f"app.main not importable here: {e}")
        from app.services import free_plan, session_tokens, subscribers
        self.main, self.tmp = main, tempfile.TemporaryDirectory()
        path = os.path.join(self.tmp.name, "f.sqlite3")
        real = free_plan.FreePlanStore
        self.store = real(path)
        self.pro, self.boom, self.calls, self.saved, self.types = False, None, [], 0, []

        async def weather(lat, lon):
            return {k: 1 for k in ("temp_f", "temp_high", "temp_low", "wind_mph", "humidity", "pressure_mb", "pressure_trend", "uv_index",
                                   "precipitation_1h", "has_recent_rain", "moon_phase", "moon_illumination", "is_major_period", "cloud_cover", "sky_condition")}

        async def generate(**kw):
            self.calls.append(kw)
            if self.boom:
                raise self.boom
            return {"primary": {}, "secondary": {}}

        def save(**kw):
            self.saved += 1
            return f"tok{self.saved}"
        sub = lambda _s, e: subscribers.Subscriber(email=e, active=self.pro, stripe_customer_id=None, stripe_subscription_id=None)
        self.patches = [mock.patch.object(*p) for p in (
            (main, "FREE_MODE", False), (main, "FreePlanStore", lambda: self.store), (free_plan, "FreePlanStore", lambda: self.store),
            (main, "get_weather_snapshot", weather), (main, "generate_llm_plan_with_retries", generate),
            (main, "enrich_member_plan", lambda p, w, ph: {**p, "enriched": True}),
            (main, "get_recent_lures", lambda *a, **k: {"primary": [], "secondary": [], "context": None}),
            (main.plan_links, "save_plan", save), (main.plan_history_store, "add_plan", lambda **kw: self.types.append(kw["plan_type"])),
            (main.rate_limits, "is_within_daily_limit", lambda *a, **k: True), (main.rate_limits, "increment_daily_count", lambda *a, **k: None),
            (subscribers.SubscriberStore, "get", sub))]
        [p.start() for p in self.patches]
        self.auth = {"Authorization": f"Bearer {session_tokens.issue('user_1', ME)}"}
        self.client = TestClient(main.app)

    def tearDown(self):
        [p.stop() for p in reversed(getattr(self, "patches", []))]
        self.env.stop()
        if hasattr(self, "tmp"):
            self.tmp.cleanup()

    def build(self):
        return self.client.post("/plan/generate", headers=self.auth,
                                json={"email": ME, "latitude": 33.6, "longitude": -83.6, "location_name": "Fox Lake"})

    def status(self):
        return self.client.post("/mobile-auth/status", headers=self.auth, json={"email": ME, "user_id": "u"}).json()

    def test_first_plan_is_free_and_complete_then_pro(self):
        self.assertEqual(self.status()["free_plan"], {"state": "available", "token": None})
        r = self.build()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json()["plan"]["enriched"])
        self.assertTrue(self.calls[0]["is_member"])               # the same plan a Pro account gets
        self.assertEqual(self.types, ["free"])
        self.assertEqual(self.status()["free_plan"], {"state": "used", "token": "tok1"})
        again = self.build()                                       # a retry after a lost answer
        self.assertEqual(again.status_code, 403)
        self.assertEqual((again.json()["detail"]["code"], again.json()["detail"]["token"]), ("pro_required", "tok1"))
        self.assertEqual(len(self.calls), 1)                       # nothing was generated

    def test_failures_and_cancelled_requests_keep_it(self):
        for err, code in ((RuntimeError("model down"), 500), (None, 200)):
            self.boom = err
            self.assertEqual(self.build().status_code, code)
        self.store._run("DELETE FROM free_plans", ())
        body = self.main.PlanGenerateRequest(email=ME, latitude=33.6, longitude=-83.6, location_name="Fox Lake")

        async def cancelled(**kw):
            raise asyncio.CancelledError()
        with mock.patch.object(self.main, "generate_llm_plan_with_retries", cancelled):
            with self.assertRaises(asyncio.CancelledError):
                asyncio.run(self.main.plan_generate(body, None, self.auth["Authorization"]))
        self.assertEqual(self.store.status(ME)["state"], "available")

    def test_second_tap_while_building(self):
        self.store.begin(ME)
        r = self.build()
        self.assertEqual((r.status_code, r.json()["detail"]["code"]), (409, "plan_building"))

    def test_pro_never_uses_the_free_plan(self):
        self.pro = True
        self.assertEqual([self.build().status_code for _ in range(3)], [200, 200, 200])
        self.assertEqual(self.types, ["member"] * 3)
        self.assertEqual(self.store.status(ME)["state"], "available")   # still theirs if Pro ends

    def test_plan_comparisons_are_pro(self):
        r = self.client.get("/mobile-auth/plan-comparisons", headers=self.auth)
        self.assertEqual((r.status_code, r.json()["detail"]["code"]), (403, "pro_required"))


if __name__ == "__main__":
    unittest.main()
