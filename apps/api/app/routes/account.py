# apps/api/app/routes/account.py
"""
In-app account deletion (App Store guideline 5.1.1(v)).

POST /mobile-auth/delete-account  {"confirm": "DELETE"}
  Deletes the signed-in account and everything stored for it
  (services/account_deletion.py). Requires a valid Clarity session token or
  Clerk session: unlike older data routes it never accepts a bare email, even
  while MOBILE_AUTH_ENFORCE is off. The response tells the app whether an Apple
  subscription is still active (the user must cancel it in iOS Settings).

GET /mobile-auth/export
  "Download my data": a ZIP of everything stored for the signed-in account
  (services/data_export.py). Same rule: a real session, never a bare email.

GET /mobile-auth/account, POST /mobile-auth/export-link, GET /export/{token}
  Account facts for the delete screen; a single-use 10-minute download link the app
  opens in Safari. Sign in with Apple is revoked on deletion (services/apple_signin.py).
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel

from app.services.session_tokens import caller_email

router = APIRouter(tags=["account"])


class DeleteAccountRequest(BaseModel):
    confirm: str
    # Accounts that use Sign in with Apple: a fresh code from Apple, so the sign-in is revoked too
    apple_authorization_code: Optional[str] = None


@router.get("/mobile-auth/account")
async def my_account(authorization: Optional[str] = Header(None)):
    """What the Delete account screen needs to explain itself: does this account use Sign in
    with Apple (the app then asks Apple to confirm), and is an Apple subscription still active."""
    email = await caller_email(authorization)
    if not email:
        raise HTTPException(status_code=401, detail="Please sign in again.")
    from app.services.subscribers import SubscriberStore
    from app.services.account_deletion import _subscription_facts
    s = SubscriberStore().get(email)
    facts = _subscription_facts(email)
    return {"email": email, "apple_signin": bool(s and s.apple_user_id), "apple_subscription_active": facts["apple_active"],
            "has_web_subscription": bool(facts["stripe_subscription_id"])}


@router.post("/mobile-auth/delete-account")
async def delete_my_account(body: DeleteAccountRequest, authorization: Optional[str] = Header(None)):
    email = await caller_email(authorization)
    if not email:
        raise HTTPException(status_code=401, detail="Please sign in again to delete your account.")
    if body.confirm != "DELETE":
        raise HTTPException(status_code=400, detail='Send confirm: "DELETE" to delete the account.')

    from app.services.account_deletion import delete_account
    from app.services.apple_signin import revoke_with_code
    # Revoke first: Apple's one-time code expires in minutes, and the account must still exist
    apple = await revoke_with_code(body.apple_authorization_code) if body.apple_authorization_code else None
    if apple:
        print(f"[AccountDeletion] Apple sign-in revoke: {apple}")
    try:
        result = await delete_account(email, dry_run=False)
    except RuntimeError as e:  # web subscription couldn't be cancelled: nothing deleted
        raise HTTPException(status_code=502, detail=str(e))
    return {
        "deleted": True,
        "apple_subscription_active": result["apple_subscription_active"],
        "apple_note": result["apple_note"],
        "web_subscription_cancelled": bool((result.get("steps") or {}).get("stripe", {}).get("cancelled")),
        "apple_signin_revoked": (apple or {}).get("revoked") if apple else None,
    }


def zip_response(content: bytes) -> Response:
    from datetime import date
    return Response(content=content, media_type="application/zip", headers={
        "Content-Disposition": f'attachment; filename="clarity-data-{date.today().isoformat()}.zip"',
        "Cache-Control": "no-store",
    })


@router.get("/mobile-auth/export")
async def export_my_data(authorization: Optional[str] = Header(None)):
    email = await caller_email(authorization)
    if not email:
        raise HTTPException(status_code=401, detail="Please sign in again to download your data.")
    from app.services.data_export import build_zip
    content = await run_in_threadpool(build_zip, email)
    print(f"[DataExport] in-app export {len(content)} bytes")
    return zip_response(content)


# ------------------------------------------------------------------ download link
EXPORT_LINK_TTL_S = 600
_used_links: set = set()


@router.post("/mobile-auth/export-link")
async def export_link(authorization: Optional[str] = Header(None)):
    """A single-use link, valid 10 minutes, that downloads the account's data ZIP. The app opens
    it in Safari, which saves the file (no native file plugin needed)."""
    email = await caller_email(authorization)
    if not email:
        raise HTTPException(status_code=401, detail="Please sign in again to download your data.")
    import time, uuid
    import jwt as _jwt
    from app.services.session_tokens import _secret
    now = int(time.time())
    token = _jwt.encode({"typ": "clarity-export", "sub": email, "iat": now, "exp": now + EXPORT_LINK_TTL_S,
                         "jti": uuid.uuid4().hex}, _secret(), algorithm="HS256")
    return {"path": f"/export/{token}", "expires_in": EXPORT_LINK_TTL_S}


@router.get("/export/{token}")
async def export_download(token: str):
    import jwt as _jwt
    from app.services.session_tokens import _secret
    try:
        claims = _jwt.decode(token, _secret(), algorithms=["HS256"])
    except _jwt.PyJWTError:
        raise HTTPException(status_code=410, detail="This download link has expired. Request a new one in the app.")
    if claims.get("typ") != "clarity-export" or claims.get("jti") in _used_links:
        raise HTTPException(status_code=410, detail="This download link was already used. Request a new one in the app.")
    _used_links.add(claims["jti"])
    from app.services.data_export import build_zip
    content = await run_in_threadpool(build_zip, claims["sub"])
    print(f"[DataExport] link export {len(content)} bytes")
    return zip_response(content)
