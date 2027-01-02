# apps/api/app/routes/sessions.py
"""
Finder sessions, chart demand and weather-cache stats (app/services/fishing_sessions.py).

  PUT  /mobile-auth/sessions/{id}          upsert session header/track (idempotent)
  POST /mobile-auth/sessions/{id}/events   batch of events (idempotent by event id)
  GET  /mobile-auth/sessions               the caller's sessions (no tracks unless asked)
  GET  /mobile-auth/sessions/{id}          one session with track + events
  POST /mobile-auth/chart-requests         "chart this lake" demand (+ notify opt-in)
  GET  /admin/chart-requests               demand per lake
  GET  /admin/weather-cache-stats          snapshot cache hit rate, OpenWeather call count
  GET  /admin/sessions                     recent sessions (summary)
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from app.routes.admin import verify_admin
from app.services.fishing_sessions import SessionStore
from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["sessions"])


class SessionUpsert(BaseModel):
    email: Optional[str] = None
    lake_type: Optional[str] = None
    lake_id: Optional[str] = Field(default=None, max_length=120)
    lake_name: Optional[str] = Field(default=None, max_length=200)
    identity_source: Optional[str] = Field(default=None, max_length=20)   # detected | selected | unidentified | named
    status: Optional[str] = Field(default=None, max_length=20)            # active | paused | ended
    started_at: Optional[str] = Field(default=None, max_length=40)
    ended_at: Optional[str] = Field(default=None, max_length=40)
    elapsed_s: Optional[int] = Field(default=None, ge=0)
    recorded_s: Optional[int] = Field(default=None, ge=0)
    paused_s: Optional[int] = Field(default=None, ge=0)
    distance_m: Optional[float] = Field(default=None, ge=0)
    track: Optional[List[Dict[str, Any]]] = None
    depth_model: Optional[str] = Field(default=None, max_length=60)
    location_source: Optional[str] = Field(default=None, max_length=20)   # foreground | native_bg
    schema_version: Optional[int] = None
    app_version: Optional[str] = Field(default=None, max_length=40)


class SessionEvent(BaseModel):
    id: str = Field(max_length=64)
    type: str = Field(max_length=40)
    ts: str = Field(max_length=40)
    schema_version: int = 1
    payload: Optional[Dict[str, Any]] = None


class EventBatch(BaseModel):
    email: Optional[str] = None
    events: List[SessionEvent] = Field(max_length=500)


class ChartRequest(BaseModel):
    email: Optional[str] = None
    lake_type: Optional[str] = Field(default=None, max_length=20)
    lake_id: Optional[str] = Field(default=None, max_length=120)
    lake_name: Optional[str] = Field(default=None, max_length=200)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    notify: bool = False


def _check_id(session_id: str) -> None:
    if not (8 <= len(session_id) <= 64) or not all(c.isalnum() or c in "-_" for c in session_id):
        raise HTTPException(status_code=400, detail="Invalid session id")


@router.put("/mobile-auth/sessions/{session_id}")
async def upsert_session(session_id: str, body: SessionUpsert, authorization: Optional[str] = Header(None)):
    _check_id(session_id)
    email = await authenticated_email(body.email, authorization, "sessions")
    try:
        data = body.model_dump(exclude={"email"})
        session = await asyncio.to_thread(SessionStore().upsert, email, session_id, data)
    except PermissionError:
        raise HTTPException(status_code=403, detail="Not allowed for this account")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    session.pop("track", None)
    return {"ok": True, "session": session}


@router.delete("/mobile-auth/sessions/{session_id}")
async def delete_session(session_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    """End and delete a trip. Its catches stay. Ok even when it never reached the server."""
    _check_id(session_id)
    email = await authenticated_email(email, authorization, "sessions")
    try:
        deleted = await asyncio.to_thread(SessionStore().delete, email, session_id)
    except PermissionError:
        raise HTTPException(status_code=403, detail="Not allowed for this account")
    return {"ok": True, "deleted": deleted}


@router.post("/mobile-auth/sessions/{session_id}/events")
async def add_session_events(session_id: str, body: EventBatch, authorization: Optional[str] = Header(None)):
    _check_id(session_id)
    email = await authenticated_email(body.email, authorization, "session-events")
    try:
        n = await asyncio.to_thread(SessionStore().add_events, email, session_id,
                                    [e.model_dump() for e in body.events])
    except PermissionError:
        raise HTTPException(status_code=403, detail="Not allowed for this account")
    return {"ok": True, "received": n}


@router.get("/mobile-auth/sessions")
async def list_sessions(limit: int = 50, include_track: bool = False, email: Optional[str] = None,
                        authorization: Optional[str] = Header(None)):
    email = await authenticated_email(email, authorization, "sessions")
    rows = await asyncio.to_thread(SessionStore().list, email, min(limit, 200), include_track)
    return {"sessions": rows}


@router.get("/mobile-auth/sessions/{session_id}")
async def get_session(session_id: str, email: Optional[str] = None, authorization: Optional[str] = Header(None)):
    _check_id(session_id)
    email = await authenticated_email(email, authorization, "sessions")
    store = SessionStore()
    row = await asyncio.to_thread(store.get, session_id)
    if not row or row["email"] != email:
        raise HTTPException(status_code=404, detail="Session not found")
    events = await asyncio.to_thread(store.events, session_id)
    return {"session": store._public(row), "events": events}


@router.post("/mobile-auth/chart-requests")
async def add_chart_request(body: ChartRequest, authorization: Optional[str] = Header(None)):
    email = await authenticated_email(body.email, authorization, "chart-requests")
    if not (body.lake_id or body.lake_name or (body.lat is not None and body.lng is not None)):
        raise HTTPException(status_code=400, detail="Lake or location required")
    await asyncio.to_thread(SessionStore().add_chart_request, email, body.model_dump(exclude={"email"}))
    return {"ok": True}


@router.get("/admin/chart-requests")
async def admin_chart_requests(password: str = Header(..., alias="X-Admin-Password")):
    verify_admin(password)
    return {"lakes": await asyncio.to_thread(SessionStore().chart_demand)}


@router.get("/admin/weather-cache-stats")
async def admin_weather_cache_stats(password: str = Header(..., alias="X-Admin-Password")):
    verify_admin(password)
    from app.services.weather import weather_cache_stats
    return weather_cache_stats()


@router.get("/admin/sessions")
async def admin_sessions(password: str = Header(..., alias="X-Admin-Password"), limit: int = 50):
    verify_admin(password)
    store = SessionStore()
    rows = await asyncio.to_thread(store._query,
                                   "SELECT * FROM fishing_sessions ORDER BY started_at DESC LIMIT ?", (min(limit, 500),))
    return {"sessions": [{**store._public(r, include_track=False), "email": r["email"]} for r in rows]}
