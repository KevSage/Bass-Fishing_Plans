# apps/api/app/routes/waypoints.py
"""
Private waypoints (app/services/waypoints.py).

  POST /mobile-auth/waypoints/sync   batch of creates/edits/deletes + changes since last sync
  GET  /mobile-auth/waypoints        the caller's waypoints (optionally one lake)
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field

from app.services.session_tokens import authenticated_email
from app.services.waypoints import WaypointStore

router = APIRouter(tags=["waypoints"])


class WaypointSync(BaseModel):
    email: Optional[str] = None
    since: Optional[float] = None                         # server_time from the previous sync
    items: List[Dict[str, Any]] = Field(default_factory=list, max_length=500)


@router.post("/mobile-auth/waypoints/sync")
async def sync_waypoints(body: WaypointSync, authorization: Optional[str] = Header(None)):
    email = await authenticated_email(body.email, authorization, "waypoints")
    def resolver(lat: float, lng: float):
        from app.services.catch_reresolve import _resolve
        from app.services.custom_lakes import CustomLakeStore
        return _resolve(email, lat, lng, CustomLakeStore())

    out = await asyncio.to_thread(WaypointStore().sync, email, body.items, body.since, resolver)
    return {"ok": True, **out}


@router.get("/mobile-auth/waypoints")
async def list_waypoints(lake_id: Optional[str] = None, email: Optional[str] = None,
                         authorization: Optional[str] = Header(None)):
    email = await authenticated_email(email, authorization, "waypoints")
    return {"waypoints": await asyncio.to_thread(WaypointStore().list, email, lake_id)}
