# apps/api/app/services/apple_signin.py
"""
Sign in with Apple token revocation (App Store guideline 5.1.1(v)): deleting an account
must also revoke the app's Apple sign-in for that user.

No Apple tokens are stored on our side. At deletion the app asks Apple to confirm (a
fresh one-time authorization code); here it's exchanged for a token and revoked at once.

Needs, on the server only (never in the repo or chat):
  APPLE_SIWA_KEY_ID       Key ID of the "Sign in with Apple" key
  APPLE_SIWA_TEAM_ID      Apple developer team ID
  APPLE_SIWA_CLIENT_ID    the app's bundle ID (com.bassclarity.app)
  APPLE_SIWA_KEY_CONTENT  the .p8 key text (literal "\\n" sequences are accepted)
Without them, revocation is skipped and reported, never an error.
"""

from __future__ import annotations

import os
import time
from typing import Any, Dict, Optional

import httpx
import jwt

APPLE = "https://appleid.apple.com"
TIMEOUT_S = 10


def configured() -> bool:
    return all(os.getenv(k) for k in ("APPLE_SIWA_KEY_ID", "APPLE_SIWA_TEAM_ID", "APPLE_SIWA_CLIENT_ID", "APPLE_SIWA_KEY_CONTENT"))


def client_secret(now: Optional[int] = None) -> str:
    """The ES256 client secret Apple expects (valid 5 minutes)."""
    now = int(now or time.time())
    key = os.environ["APPLE_SIWA_KEY_CONTENT"].replace("\\n", "\n")
    return jwt.encode(
        {"iss": os.environ["APPLE_SIWA_TEAM_ID"], "iat": now, "exp": now + 300, "aud": APPLE,
         "sub": os.environ["APPLE_SIWA_CLIENT_ID"]},
        key, algorithm="ES256", headers={"kid": os.environ["APPLE_SIWA_KEY_ID"]},
    )


async def revoke_with_code(code: str) -> Dict[str, Any]:
    """Exchange a fresh authorization code and revoke the resulting token. Never raises."""
    if not configured():
        return {"revoked": False, "skipped": "Sign in with Apple key not configured on the server"}
    if not code:
        return {"revoked": False, "skipped": "no authorization code from the app"}
    cid = os.environ["APPLE_SIWA_CLIENT_ID"]
    try:
        secret = client_secret()
        async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
            tok = await client.post(f"{APPLE}/auth/token", data={
                "client_id": cid, "client_secret": secret, "code": code, "grant_type": "authorization_code"})
            if tok.status_code != 200:
                return {"revoked": False, "error": f"token exchange HTTP {tok.status_code}"}
            body = tok.json()
            token, hint = (body.get("refresh_token"), "refresh_token") if body.get("refresh_token") else (body.get("access_token"), "access_token")
            if not token:
                return {"revoked": False, "error": "Apple returned no token"}
            rv = await client.post(f"{APPLE}/auth/revoke", data={
                "client_id": cid, "client_secret": secret, "token": token, "token_type_hint": hint})
            return {"revoked": rv.status_code == 200, **({} if rv.status_code == 200 else {"error": f"revoke HTTP {rv.status_code}"})}
    except Exception as e:
        return {"revoked": False, "error": f"{type(e).__name__}"}
