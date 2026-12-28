# apps/api/app/routes/my_waters.py
"""
My Waters (services/my_waters.py). Owner-only; Clarity token or Clerk session.

GET /mobile-auth/my-waters               saved waters in the angler's order + home water
PUT /mobile-auth/my-waters/order         {"items": [{"lake_type", "lake_id"}, ...]}
PUT /mobile-auth/my-waters/home          {"lake_type", "lake_id"} (nulls clear it)

Saving and removing waters still go through /mobile-auth/add-favorite and
/remove-favorite (free-account limit enforced there).
"""

from __future__ import annotations

from typing import Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from pydantic import BaseModel

from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["my-waters"])


class OrderRequest(BaseModel):
    items: List[Dict[str, str]]
    email: Optional[str] = None


class HomeRequest(BaseModel):
    lake_type: Optional[str] = None
    lake_id: Optional[str] = None
    email: Optional[str] = None


@router.get("/mobile-auth/my-waters")
async def get_my_waters(background: BackgroundTasks, email: Optional[str] = None,
                        authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "my-waters")
    from app.services.my_waters import list_waters, shorelines_to_fetch
    out = list_waters(owner)
    missing = shorelines_to_fetch(out["waters"])
    if missing:
        # Fetch official shorelines not cached yet; the next load draws them (this one uses the fallback)
        from app.services.official_water import warm
        background.add_task(warm, missing)
    return out


@router.put("/mobile-auth/my-waters/order")
async def put_order(body: OrderRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "my-waters")
    from app.services.my_waters import set_order
    return set_order(owner, body.items)


@router.put("/mobile-auth/my-waters/home")
async def put_home(body: HomeRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "my-waters")
    if bool(body.lake_type) != bool(body.lake_id):
        raise HTTPException(status_code=400, detail="Send lake_type and lake_id together (or neither to clear).")
    from app.services.my_waters import set_home
    try:
        return set_home(owner, body.lake_type, body.lake_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
