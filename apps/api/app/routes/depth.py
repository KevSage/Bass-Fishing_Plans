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


# ---------------------------------------------------------------- personal charts
# Private to the owner (app/services/personal_charts.py). Under /mobile-auth so the
# app's session token is attached; the web app's Clerk token is accepted too.
from app.services.personal_charts import PersonalChartStore  # noqa: E402
import base64  # noqa: E402


@router.get("/mobile-auth/depth/charts")
async def my_charts(email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "depth-charts")
    return {"charts": await asyncio.to_thread(PersonalChartStore().list, owner)}


async def _chart_blob(chart_id: str, kind: str, email: Optional[str], authorization: Optional[str]) -> Response:
    owner = await authenticated_email(email, authorization, "depth-charts")
    body = await asyncio.to_thread(PersonalChartStore().blob, owner, chart_id, kind)
    if body is None:
        raise HTTPException(status_code=404, detail="Chart not found")
    return Response(content=body, media_type="application/octet-stream",
                    headers={"Content-Encoding": "gzip", "Cache-Control": "private, max-age=86400"})


@router.get("/mobile-auth/depth/charts/{chart_id}/grid")
async def my_chart_grid(chart_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    return await _chart_blob(chart_id, "grid", email, authorization)


@router.get("/mobile-auth/depth/charts/{chart_id}/confidence")
async def my_chart_confidence(chart_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    return await _chart_blob(chart_id, "conf", email, authorization)


@router.delete("/mobile-auth/depth/charts/{chart_id}")
async def delete_my_chart(chart_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "depth-charts")
    if not await asyncio.to_thread(PersonalChartStore().delete, owner, chart_id):
        raise HTTPException(status_code=404, detail="Chart not found")
    return {"ok": True}


class ChartImport(BaseModel):
    email: str
    meta: dict
    grid_b64: str          # raw uint16 LE grid (not gzipped)
    conf_b64: str          # raw uint8 confidence per cell


@router.post("/admin/personal-charts/import")
async def admin_import_chart(body: ChartImport, password: str = Header(..., alias="X-Admin-Password")):
    """Load a chart built offline (until in-app CSV import exists)."""
    verify_admin(password)
    try:
        cid = await asyncio.to_thread(PersonalChartStore().create, body.email, body.meta,
                                      base64.b64decode(body.grid_b64), base64.b64decode(body.conf_b64))
    except (ValueError, KeyError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"ok": True, "chart_id": cid}
