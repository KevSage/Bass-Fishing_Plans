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


@router.post("/mobile-auth/delete-account")
async def delete_my_account(body: DeleteAccountRequest, authorization: Optional[str] = Header(None)):
    email = await caller_email(authorization)
    if not email:
        raise HTTPException(status_code=401, detail="Please sign in again to delete your account.")
    if body.confirm != "DELETE":
        raise HTTPException(status_code=400, detail='Send confirm: "DELETE" to delete the account.')

    from app.services.account_deletion import delete_account
    try:
        result = await delete_account(email, dry_run=False)
    except RuntimeError as e:  # web subscription couldn't be cancelled: nothing deleted
        raise HTTPException(status_code=502, detail=str(e))
    return {
        "deleted": True,
        "apple_subscription_active": result["apple_subscription_active"],
        "apple_note": result["apple_note"],
        "web_subscription_cancelled": bool((result.get("steps") or {}).get("stripe", {}).get("cancelled")),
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
