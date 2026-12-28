# apps/api/app/routes/sonar.py
"""
Fishfinder data upload (services/sonar_uploads.py). Owner-only.

GET    /mobile-auth/depth/formats          supported exports (+ not supported yet), help text
POST   /mobile-auth/depth/scans            stage a file -> review summary (Pro)
       {lake_key, lake_name?, format?, filename?, text | gzip_b64}
POST   /mobile-auth/depth/scans/{id}/add   add to the lake map (Pro); builds in the background
       {confirm_outside?: bool}  required when most readings are off the chosen lake
GET    /mobile-auth/depth/scans/{id}       status: staged | processing | added | failed (+ result)
GET    /mobile-auth/depth/scans?lake_key=  the angler's scans (on one water)
DELETE /mobile-auth/depth/scans/{id}       discard / remove a scan (the chart is rebuilt without it)

Not Pro: 403 {"detail": {"code": "pro_required", ...}}. The page and help stay
visible to everyone; removing your own data is never gated.
"""

from __future__ import annotations

import asyncio
import base64
import gzip
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.services import sonar_uploads as su
from app.services.lake_keys import is_key
from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["sonar"])

PRO_REQUIRED = {"code": "pro_required",
                "message": "Building your own depth map from fishfinder scans is part of Clarity Pro."}


class StageRequest(BaseModel):
    email: Optional[str] = None
    lake_key: str
    lake_name: Optional[str] = None
    format: Optional[str] = None
    filename: Optional[str] = None
    text: Optional[str] = None
    gzip_b64: Optional[str] = None


class AddRequest(BaseModel):
    email: Optional[str] = None
    confirm_outside: bool = False


def _decode_text(body: StageRequest) -> str:
    if body.text is not None:
        return body.text
    if body.gzip_b64:
        try:
            raw = gzip.decompress(base64.b64decode(body.gzip_b64))
        except Exception:
            raise HTTPException(status_code=400, detail="The file couldn't be read.")
        if len(raw) > su.MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="This file is too large to upload (60 MB limit).")
        return raw.decode("utf-8", errors="replace")
    raise HTTPException(status_code=400, detail="No file was sent.")


@router.get("/mobile-auth/depth/formats")
async def formats():
    return su.formats_public()


@router.post("/mobile-auth/depth/scans")
async def stage_scan(body: StageRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "sonar")
    if not su.can_upload(owner):
        raise HTTPException(status_code=403, detail=PRO_REQUIRED)
    if not is_key(body.lake_key):
        raise HTTPException(status_code=400, detail="Choose the lake this scan is from.")
    text = _decode_text(body)
    try:
        return await run_in_threadpool(lambda: asyncio.run(su.stage(
            owner, body.lake_key, text, label=body.filename or "", lake_name=body.lake_name or "", fmt=body.format)))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


def _run_add(owner: str, scan_id: str) -> None:
    asyncio.run(su.add(owner, scan_id))


@router.post("/mobile-auth/depth/scans/{scan_id}/add", status_code=202)
async def add_scan(scan_id: str, body: AddRequest, background: BackgroundTasks,
                   authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "sonar")
    if not su.can_upload(owner):
        raise HTTPException(status_code=403, detail=PRO_REQUIRED)
    store = su.SonarScanStore()
    r = store.get(owner, scan_id)
    if not r:
        raise HTTPException(status_code=404, detail="Scan not found. Choose the file again.")
    current = su.public_scan(r)["status"]
    if current in ("added", "processing"):
        return su.public_scan(r)                      # double tap / retry: nothing to do
    if (r.get("summary") or {}).get("lake_check") == "elsewhere" and not body.confirm_outside:
        raise HTTPException(status_code=409, detail={
            "code": "outside_lake",
            "message": "Most of this scan is outside the lake you chose. Pick the right lake, or confirm to add it anyway."})
    store.set(owner, scan_id, status="processing", error=None)
    background.add_task(_run_add, owner, scan_id)
    return su.public_scan(store.get(owner, scan_id))


@router.get("/mobile-auth/depth/scans/{scan_id}")
async def get_scan(scan_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "sonar")
    r = su.SonarScanStore().get(owner, scan_id)
    if not r:
        raise HTTPException(status_code=404, detail="Scan not found")
    return su.public_scan(r)


@router.get("/mobile-auth/depth/scans")
async def list_scans(lake_key: Optional[str] = None, email: Optional[str] = None,
                     authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "sonar")
    rows = su.SonarScanStore().list(owner, lake_key, ("added", "processing", "failed"))
    return {"scans": [su.public_scan(r) for r in rows]}


@router.delete("/mobile-auth/depth/scans/{scan_id}")
async def delete_scan(scan_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(email, authorization, "sonar")
    try:
        return await run_in_threadpool(lambda: asyncio.run(su.remove(owner, scan_id)))
    except LookupError:
        raise HTTPException(status_code=404, detail="Scan not found")


# ---------------------------------------------------------------- discovery (behind DISCOVERY_ENABLED)
# GET  /mobile-auth/depth/scans/{id}/series       per-second survey for replay (owner's own data)
# GET  /mobile-auth/depth/scans/{id}/discovery    passes to revisit + the angler's decisions
# PUT  /mobile-auth/depth/discovery/marks         {scan_id, candidate_id, shortlisted?, verified?, dismissed?}
# GET  /mobile-auth/depth/discovery/shortlist     saved-for-next-trip passes (?lake_key=)

from app.services import discovery as dv  # noqa: E402


def _discovery_on() -> None:
    if not dv.enabled():
        raise HTTPException(status_code=404, detail="Not found")


class MarkRequest(BaseModel):
    email: Optional[str] = None
    scan_id: str
    candidate_id: str
    shortlisted: Optional[bool] = None
    verified: Optional[bool] = None
    dismissed: Optional[bool] = None


@router.get("/mobile-auth/depth/scans/{scan_id}/series")
async def scan_series(scan_id: str, from_s: Optional[int] = None, to_s: Optional[int] = None,
                      email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    _discovery_on()
    owner = await authenticated_email(email, authorization, "sonar")
    out = await run_in_threadpool(su.series_for, owner, scan_id)
    if not out:
        raise HTTPException(status_code=404, detail="Scan not found")
    rows = out["rows"]
    if from_s is not None or to_s is not None:
        lo, hi = from_s if from_s is not None else 0, to_s if to_s is not None else 10 ** 9
        rows = [r for r in rows if lo <= r[0] <= hi]
    t0 = out["t0_ms"]
    from datetime import datetime, timezone
    return {**{k: v for k, v in out.items() if k not in ("rows", "t0_ms")},
            "t0_utc": datetime.fromtimestamp(t0 / 1000, timezone.utc).isoformat() if t0 is not None else None,
            "columns": ["sec", "depth_m", "temp_c", "lat", "lng"],
            "rows": [[r[0], r[1], r[2], round(r[3], 6) if r[3] is not None else None,
                      round(r[4], 6) if r[4] is not None else None] for r in rows]}


@router.get("/mobile-auth/depth/scans/{scan_id}/discovery")
async def scan_discovery(scan_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    _discovery_on()
    owner = await authenticated_email(email, authorization, "sonar")
    out = await run_in_threadpool(su.discovery_for, owner, scan_id)
    if out is None:
        raise HTTPException(status_code=404, detail="Scan not found")
    marks = {m["candidate_id"]: m for m in dv.MarkStore().for_scan(owner, scan_id)}
    cands = [{**c, "mark": marks.pop(c["id"], None)} for c in out["candidates"]]
    # decisions on passes an earlier detector proposed stay visible, from their snapshot
    return {**out, "candidates": cands, "earlier_marks": list(marks.values())}


@router.put("/mobile-auth/depth/discovery/marks")
async def put_mark(body: MarkRequest, authorization: Optional[str] = Header(None)):
    _discovery_on()
    owner = await authenticated_email(body.email, authorization, "sonar")
    out = await run_in_threadpool(su.discovery_for, owner, body.scan_id)
    if out is None:
        raise HTTPException(status_code=404, detail="Scan not found")
    store = dv.MarkStore()
    cand = next((c for c in out["candidates"] if c["id"] == body.candidate_id), None)
    if not cand:
        prior = store.get(owner, body.candidate_id)
        if not prior:
            raise HTTPException(status_code=404, detail="Pass not found")
        cand = {"id": prior["candidate_id"], "scan_id": prior["scan_id"], "lake_key": prior["lake_key"],
                **prior["snapshot"]}
    flags = {k: v for k, v in (("shortlisted", body.shortlisted), ("verified", body.verified),
                               ("dismissed", body.dismissed)) if v is not None}
    return store.set(owner, cand, **flags)


@router.get("/mobile-auth/depth/discovery/shortlist")
async def shortlist(lake_key: Optional[str] = None, email: Optional[str] = None,
                    authorization: Optional[str] = Header(None)):
    _discovery_on()
    owner = await authenticated_email(email, authorization, "sonar")
    return {"passes": dv.MarkStore().shortlist(owner, lake_key)}
