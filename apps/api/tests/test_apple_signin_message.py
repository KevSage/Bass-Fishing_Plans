"""Apple sign-in without an email for an unknown account: our instructions arrive as written (400),
never wrapped in "An unexpected error occurred" (500)."""
import os
import unittest
from unittest import mock

from fastapi import HTTPException

from app.routes import mobile_auth


class AppleSignInMessage(unittest.IsolatedAsyncioTestCase):
    async def test_unknown_account_without_email_keeps_our_message(self):
        req = mock.Mock(email=None, first_name=None, last_name=None, identity_token="t")
        store = mock.Mock()
        store.get_by_apple_id.return_value = None
        fn = next(r.endpoint for r in mobile_auth.router.routes if r.path.endswith("/apple-sign-in"))
        with mock.patch.object(mobile_auth, "JWT_SECRET", "test-secret"), \
                mock.patch.dict(os.environ, {"APPLE_CLIENT_ID": "com.example.app"}), \
                mock.patch.object(mobile_auth, "_subs_store", store), \
                mock.patch.object(mobile_auth, "get_apple_public_keys", mock.AsyncMock(return_value={"keys": [{"kid": "x"}]})), \
                mock.patch.object(mobile_auth.jwt, "get_unverified_header", return_value={"kid": "x"}), \
                mock.patch("jwt.algorithms.RSAAlgorithm.from_jwk", return_value="key"), \
                mock.patch.object(mobile_auth.jwt, "decode", return_value={"sub": "apple-1"}):
            with self.assertRaises(HTTPException) as got:
                await fn(req)
        self.assertEqual(got.exception.status_code, 400)
        self.assertIn("Stop Using Apple ID", got.exception.detail)
