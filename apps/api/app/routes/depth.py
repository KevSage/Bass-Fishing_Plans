# apps/api/app/routes/depth.py
"""
Depth maps (see app/services/depth_maps.py).

Public (public-domain survey data, nothing user-specific):
  GET /depth/lakes                 lakes with a depth map + grid metadata
  GET /depth/lakes/{id}/grid       bottom-elevation grid (gzip; cached forever per grid_version)
  GET /depth/lakes/{id}/level      current lake level from the USGS gauge
Signed-in:
  POST /mobile-auth/depth-checks   app estimate vs. sonar reading at a spot
Admin:
  GET /admin/depth-checks          checks + accuracy summary
"""

from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Response
from pydantic import BaseModel, Field

from app.routes.admin import verify_admin
from app.services import depth_maps
from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["depth"])


@router.get("/depth/lakes")
async def depth_lakes():
    return {"lakes": depth_maps.list_lakes()}


@router.get("/depth/lakes/{lake_id}/grid")
async def depth_grid(lake_id: str):
    path = depth_maps.grid_path(lake_id)
    if not path:
        raise HTTPException(status_code=404, detail="No depth map for this lake")
    with open(path, "rb") as f:
        body = f.read()
    # Stored gzipped; the client's HTTP stack inflates it transparently.
    return Response(content=body, media_type="application/octet-stream", headers={
        "Content-Encoding": "gzip",
        "Cache-Control": "public, max-age=31536000, immutable",
    })


@router.get("/depth/lakes/{lake_id}/level")
async def depth_level(lake_id: str):
    level = await depth_maps.current_level(lake_id)
    if level is None:
        raise HTTPException(status_code=404, detail="No depth map for this lake")
    return level


class DepthCheck(BaseModel):
    email: Optional[str] = None
    lake_id: str
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    gps_accuracy_m: Optional[float] = None
    estimate_ft: Optional[float] = None
    range_low_ft: Optional[float] = None
    range_high_ft: Optional[float] = None
    level_ft: Optional[float] = None
    observed_ft: Optional[float] = Field(default=None, ge=0, le=500)
    note: Optional[str] = Field(default=None, max_length=500)
    client_time: Optional[str] = Field(default=None, max_length=40)


@router.post("/mobile-auth/depth-checks")
async def add_depth_check(check: DepthCheck, authorization: Optional[str] = Header(None)):
    email = await authenticated_email(check.email, authorization, "depth-checks")
    if check.lake_id not in depth_maps.LAKES:
        raise HTTPException(status_code=404, detail="No depth map for this lake")
    row = check.model_dump()
    row["email"] = email
    await asyncio.to_thread(depth_maps.DepthCheckStore().add, row)
    return {"ok": True}


@router.get("/admin/depth-checks")
async def list_depth_checks(password: str = Header(..., alias="X-Admin-Password"), limit: int = 500):
    verify_admin(password)
    rows = await asyncio.to_thread(depth_maps.DepthCheckStore().recent, limit)
    return {"summary": depth_maps.check_summary(rows), "checks": rows}
