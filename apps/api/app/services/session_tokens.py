# apps/api/app/services/session_tokens.py
"""
Who is calling? Signed session tokens for the mobile app.

Before this, every /mobile-auth data route trusted the email in the request
body: anyone who knew an email could read or delete that person's catches,
lakes and plans. Now:

  - Every sign-in (Apple, email, sign-up) returns a signed token
    (HS256, JWT_SECRET, 60 days). The app sends it as `Authorization: Bearer`.
  - `authenticated_email()` returns the caller's email from that token (or,
    for the website, from the Clerk session) and rejects requests for
    someone else's email.
  - Rollout: while MOBILE_AUTH_ENFORCE is off, requests without a token still
    work (older app builds) and are counted per route; GET /admin/auth-legacy
    shows the counts. Set MOBILE_AUTH_ENFORCE=1 on Render once they stop.
  - Existing signed-in installs get a token once via /mobile-auth/session-token
    by proving their stored account id (Apple id on file, or Clerk user id).
    Disabled automatically when enforcement is on.
"""

from __future__ import annotations

import os
import time
from collections import Counter
from typing import Any, Dict, Optional

import jwt
from fastapi import HTTPException

TOKEN_TYPE = "clarity-mobile"
TOKEN_TTL_S = 60 * 24 * 3600          # 60 days
REFRESH_AFTER_S = 7 * 24 * 3600       # app refreshes tokens older than a week

_legacy_counts: Counter = Counter()
_legacy_since = time.time()


def enforce() -> bool:
    return os.getenv("MOBILE_AUTH_ENFORCE", "").strip().lower() in ("1", "true", "yes", "on")


def _secret() -> str:
    s = os.getenv("JWT_SECRET")
    if not s:
        raise HTTPException(status_code=500, detail="JWT_SECRET not configured")
    return s


def issue(user_id: str, email: str) -> str:
    now = int(time.time())
    return jwt.encode({"sub": user_id, "email": email.lower().strip(), "typ": TOKEN_TYPE,
                       "iat": now, "exp": now + TOKEN_TTL_S}, _secret(), algorithm="HS256")


def verify(token: str) -> Optional[Dict[str, Any]]:
    """Payload of a valid, unexpired Clarity token, else None. Accepts the older
    Apple sign-in tokens (no 'typ') that were already issued by create_jwt()."""
    try:
        payload = jwt.decode(token, _secret(), algorithms=["HS256"])
    except (jwt.PyJWTError, HTTPException):
        return None
    if payload.get("typ") not in (None, TOKEN_TYPE) or not payload.get("email"):
        return None
    return payload


def needs_refresh(payload: Dict[str, Any]) -> bool:
    return time.time() - float(payload.get("iat") or 0) > REFRESH_AFTER_S


def _bearer(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        tok = authorization[7:].strip()
        return tok or None
    return None


async def caller_email(authorization: Optional[str]) -> Optional[str]:
    """Email proven by the Authorization header (Clarity token, or Clerk session for web)."""
    tok = _bearer(authorization)
    if not tok:
        return None
    payload = verify(tok)
    if payload:
        return payload["email"].lower()
    try:  # website: Clerk session JWT
        from app.routes.members import verify_clerk_session
        return (await verify_clerk_session(authorization)).lower()
    except Exception:
        return None


async def authenticated_email(claimed_email: Optional[str], authorization: Optional[str], route: str) -> str:
    """The email this request may act as.

    Token present: it must be valid and match the claimed email (if any).
    No token: allowed (and counted) until MOBILE_AUTH_ENFORCE is on."""
    claimed = (claimed_email or "").lower().strip() or None
    email = await caller_email(authorization)
    if email:
        if claimed and claimed != email:
            raise HTTPException(status_code=403, detail="Not allowed for this account")
        return email
    if _bearer(authorization):
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    if enforce():
        raise HTTPException(status_code=401, detail="Sign in required")
    if not claimed:
        raise HTTPException(status_code=401, detail="Sign in required")
    _legacy_counts[route] += 1
    return claimed


def legacy_stats() -> Dict[str, Any]:
    return {"enforcing": enforce(), "since_epoch": int(_legacy_since),
            "unauthenticated_requests_by_route": dict(_legacy_counts.most_common())}
