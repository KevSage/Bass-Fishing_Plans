# apps/api/app/routes/catches.py
"""
Catch logging endpoints.
"""
from __future__ import annotations

from typing import Dict, List, Optional
from fastapi import APIRouter, BackgroundTasks, HTTPException, Header
from pydantic import BaseModel

from app.routes.members import verify_clerk_session
from app.services.catches import CatchStore, location_source_for_update
from app.services.storage import signed_media_url
from app.services.custom_lakes import CustomLakeStore
from app.services.catch_weather import schedule_fill, provenance_for_update

router = APIRouter()
catch_store = CatchStore()
custom_lake_store = CustomLakeStore()


# =============================================================================
# REQUEST/RESPONSE MODELS
# =============================================================================

class CreateCatchRequest(BaseModel):
    date: str  # YYYY-MM-DD
    species: str
    lat: Optional[float] = None    # None: no position (GPS off, photo without location)
    lng: Optional[float] = None
    time: Optional[str] = None  # HH:MM
    weight: Optional[float] = None
    length: Optional[float] = None
    lure: Optional[str] = None
    color: Optional[str] = None
    notes: Optional[str] = None
    photo_url: Optional[str] = None
    lake_id: Optional[str] = None
    lake_type: str = "unresolved"  # 'known', 'custom', 'unresolved'
    lake_name: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    source: str = "manual"  # 'camera', 'library', 'manual'
    temp: Optional[float] = None
    wind_speed: Optional[float] = None
    wind_direction: Optional[str] = None
    pressure: Optional[float] = None
    sky_condition: Optional[str] = None
    weather_source: Optional[str] = None  # 'manual' if the angler typed conditions; else server fills
    utc_offset_min: Optional[int] = None  # sent by builds that save the local day (catch_dates.py)
    client_id: Optional[str] = None  # one per catch, made at Save; retries return the same row
    location_source: Optional[str] = None   # gps | photo | manual (none when there is no position)


class CatchResponse(BaseModel):
    id: str
    date: str
    time: Optional[str]
    species: str
    weight: Optional[float]
    length: Optional[float]
    lure: Optional[str]
    color: Optional[str]
    notes: Optional[str]
    photo_url: Optional[str]
    lat: Optional[float]
    lng: Optional[float]
    lake_id: Optional[str]
    lake_type: str
    lake_name: Optional[str]
    city: Optional[str]
    state: Optional[str]
    source: str
    created_at: str
    temp: Optional[float] = None
    wind_speed: Optional[float] = None
    wind_direction: Optional[str] = None
    pressure: Optional[float] = None
    sky_condition: Optional[str] = None
    weather_source: Optional[str] = None
    water_temp: Optional[float] = None
    water_temp_source: Optional[str] = None
    lake_key: Optional[str] = None
    client_id: Optional[str] = None
    location_source: Optional[str] = None
    session_id: Optional[str] = None


# =============================================================================
# ENDPOINTS
# =============================================================================

@router.post("/catches")
async def create_catch(
    request: CreateCatchRequest,
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(None),
) -> Dict:
    """
    Create a new catch record.
    """
    email = await verify_clerk_session(authorization)
    
    # Create the catch
    catch_id, created = catch_store.create_or_get(
        email=email,
        date=request.date,
        species=request.species,
        lat=request.lat,
        lng=request.lng,
        time=request.time,
        weight=request.weight,
        length=request.length,
        lure=request.lure,
        color=request.color,
        notes=request.notes,
        photo_url=request.photo_url,
        lake_id=request.lake_id,
        lake_type=request.lake_type,
        lake_name=request.lake_name,
        city=request.city,
        state=request.state,
        source=request.source,
        temp=request.temp,
        wind_speed=request.wind_speed,
        wind_direction=request.wind_direction,
        pressure=request.pressure,
        sky_condition=request.sky_condition,
        weather_source=request.weather_source,
        utc_offset_min=request.utc_offset_min,
        client_id=request.client_id,
            location_source=request.location_source,
    )
    if not created:  # a retried save: no second weather fill, count or alert
        return {"success": True, "catch_id": catch_id, "duplicate": True}
    schedule_fill(background_tasks, catch_id, email)  # historical weather + USGS water temp

    # If this is a custom lake, increment catch count
    if request.lake_type == "custom" and request.lake_id:
        custom_lake_store.increment_catch_count(request.lake_id, email)

    # Check achievement proximity and send notification if close to milestone
    try:
        import asyncio
        from app.services.achievement_alerts import check_and_notify_achievement
        asyncio.create_task(check_and_notify_achievement(email))
    except Exception as e:
        # Don't fail the catch creation if notification fails
        print(f"[catches] Achievement notification check failed: {e}")

    return {
        "success": True,
        "catch_id": catch_id,
    }


@router.get("/catches")
async def list_catches(
    authorization: Optional[str] = Header(None),
    limit: int = 50,
    offset: int = 0,
    lake_key: Optional[str] = None,
) -> Dict:
    """
    List the authenticated user's catches, newest first, a page at a time
    (up to CatchStore.MAX_PAGE per call; page with next_offset).
    """
    email = await verify_clerk_session(authorization)

    # Was capped at 100, silently hiding older catches from the web app.
    page = catch_store.page(email, limit, offset, lake_key)
    catches, total = page["catches"], page["total"]
    
    return {
        "catches": [
            CatchResponse(
                id=c.id,
                date=c.date,
                time=c.time,
                species=c.species,
                weight=c.weight,
                length=c.length,
                lure=c.lure,
                color=c.color,
                notes=c.notes,
                photo_url=signed_media_url(c.photo_url),
                lat=c.lat,
                lng=c.lng,
                lake_id=c.lake_id,
                lake_type=c.lake_type,
                lake_name=c.lake_name,
                city=c.city,
                state=c.state,
                source=c.source,
                created_at=c.created_at,
                temp=c.temp,
                wind_speed=c.wind_speed,
                wind_direction=c.wind_direction,
                pressure=c.pressure,
                sky_condition=c.sky_condition,
                weather_source=c.weather_source,
                water_temp=c.water_temp,
                water_temp_source=c.water_temp_source,
                lake_key=c.lake_key,
                client_id=c.client_id,
                location_source=c.location_source,
                session_id=c.session_id,
            ).model_dump()
            for c in catches
        ],
        "total": total,
        "limit": page["limit"],
        "offset": page["offset"],
        "has_more": page["has_more"],
        "next_offset": page["next_offset"],
    }


@router.get("/catches/{catch_id}")
async def get_catch(
    catch_id: str,
    authorization: Optional[str] = Header(None),
) -> Dict:
    """
    Get a single catch by ID.
    """
    email = await verify_clerk_session(authorization)
    
    catch = catch_store.get(catch_id, email)
    
    if not catch:
        raise HTTPException(status_code=404, detail="Catch not found")
    
    return {
        "catch": CatchResponse(
            id=catch.id,
            date=catch.date,
            time=catch.time,
            species=catch.species,
            weight=catch.weight,
            length=catch.length,
            lure=catch.lure,
            color=catch.color,
            notes=catch.notes,
            photo_url=signed_media_url(catch.photo_url),
            lat=catch.lat,
            lng=catch.lng,
            lake_id=catch.lake_id,
            lake_type=catch.lake_type,
            lake_name=catch.lake_name,
            city=catch.city,
            state=catch.state,
            source=catch.source,
            created_at=catch.created_at,
            # ✅ FIX: Changed 'c' to 'catch' here
            temp=catch.temp,
            wind_speed=catch.wind_speed,
            wind_direction=catch.wind_direction,
            pressure=catch.pressure,
            sky_condition=catch.sky_condition,
            weather_source=catch.weather_source,
            water_temp=catch.water_temp,
            water_temp_source=catch.water_temp_source,
            lake_key=catch.lake_key,
            client_id=catch.client_id,
            location_source=catch.location_source,
        ).model_dump()
    }


@router.put("/catches/{catch_id}")
async def update_catch(
    catch_id: str,
    request: CreateCatchRequest, # We reuse the creation model for updates
    background_tasks: BackgroundTasks,
    authorization: Optional[str] = Header(None),
) -> Dict:
    """
    Update an existing catch.
    """
    email = await verify_clerk_session(authorization)
    
    # Check if catch exists and belongs to user
    existing = catch_store.get(catch_id, email)
    if not existing:
        raise HTTPException(status_code=404, detail="Catch not found")

    # Perform update
    updated_catch = catch_store.update(
        catch_id=catch_id,
        email=email,
        date=request.date,
        time=request.time,
        species=request.species,
        weight=request.weight,
        length=request.length,
        lure=request.lure,
        color=request.color,
        notes=request.notes,
        photo_url=request.photo_url,
        lat=request.lat,
        lng=request.lng,
        lake_id=request.lake_id,
        lake_type=request.lake_type,
        lake_name=request.lake_name,
        city=request.city,
        state=request.state,
        source=request.source,
        temp=request.temp,
        wind_speed=request.wind_speed,
        wind_direction=request.wind_direction,
        pressure=request.pressure,
        sky_condition=request.sky_condition,
        **location_source_for_update(existing, request.lat, request.lng, request.location_source),
        **provenance_for_update(existing, request),
        # NULL when an older build saves: it may have shifted the date again.
        utc_offset_min=request.utc_offset_min,
    )

    if not updated_catch:
        raise HTTPException(status_code=500, detail="Failed to update catch")
    schedule_fill(background_tasks, catch_id, email)

    return {
        "success": True,
        "catch": CatchResponse(
            id=updated_catch.id,
            date=updated_catch.date,
            time=updated_catch.time,
            species=updated_catch.species,
            weight=updated_catch.weight,
            length=updated_catch.length,
            lure=updated_catch.lure,
            color=updated_catch.color,
            notes=updated_catch.notes,
            photo_url=signed_media_url(updated_catch.photo_url),
            lat=updated_catch.lat,
            lng=updated_catch.lng,
            lake_id=updated_catch.lake_id,
            lake_type=updated_catch.lake_type,
            lake_name=updated_catch.lake_name,
            city=updated_catch.city,
            state=updated_catch.state,
            source=updated_catch.source,
            created_at=updated_catch.created_at,
            # ✅ FIX: Added missing weather fields to update response
            temp=updated_catch.temp,
            wind_speed=updated_catch.wind_speed,
            wind_direction=updated_catch.wind_direction,
            pressure=updated_catch.pressure,
            sky_condition=updated_catch.sky_condition,
            weather_source=updated_catch.weather_source,
            water_temp=updated_catch.water_temp,
            water_temp_source=updated_catch.water_temp_source,
            lake_key=updated_catch.lake_key,
        ).model_dump()
    }

@router.delete("/catches/{catch_id}")
async def delete_catch(
    catch_id: str,
    authorization: Optional[str] = Header(None),
) -> Dict:
    """
    Delete a catch.
    """
    email = await verify_clerk_session(authorization)
    
    # Get catch first to check lake_type for decrementing
    catch = catch_store.get(catch_id, email)
    
    if not catch:
        raise HTTPException(status_code=404, detail="Catch not found")
    
    # Delete the catch
    deleted = catch_store.delete(catch_id, email)
    
    if not deleted:
        raise HTTPException(status_code=404, detail="Catch not found")
    from app.routes.media import delete_media_for_catch
    delete_media_for_catch(email, catch_id)   # its highlight clips go with it
    
    # If this was a custom lake catch, decrement count
    if catch.lake_type == "custom" and catch.lake_id:
        custom_lake_store.decrement_catch_count(catch.lake_id, email)
    
    return {
        "success": True,
        "deleted_id": catch_id,
    }


@router.get("/catches/by-lake/{lake_id}")
async def list_catches_by_lake(
    lake_id: str,
    lake_type: str = "known",
    authorization: Optional[str] = Header(None),
) -> Dict:
    """
    List all catches at a specific lake.
    """
    email = await verify_clerk_session(authorization)
    
    if lake_type not in ("known", "custom"):
        raise HTTPException(status_code=400, detail="lake_type must be 'known' or 'custom'")
    
    catches = catch_store.list_by_lake(email, lake_id, lake_type)
    
    return {
        "catches": [
            CatchResponse(
                id=c.id,
                date=c.date,
                time=c.time,
                species=c.species,
                weight=c.weight,
                length=c.length,
                lure=c.lure,
                color=c.color,
                notes=c.notes,
                photo_url=signed_media_url(c.photo_url),
                lat=c.lat,
                lng=c.lng,
                lake_id=c.lake_id,
                lake_type=c.lake_type,
                lake_name=c.lake_name,
                city=c.city,
                state=c.state,
                source=c.source,
                created_at=c.created_at,
                temp=c.temp,
                wind_speed=c.wind_speed,
                wind_direction=c.wind_direction,
                pressure=c.pressure,
                sky_condition=c.sky_condition,
                weather_source=c.weather_source,
                water_temp=c.water_temp,
                water_temp_source=c.water_temp_source,
                lake_key=c.lake_key,
                client_id=c.client_id,
                location_source=c.location_source,
                session_id=c.session_id,
            ).model_dump()
            for c in catches
        ],
        "total": len(catches),
    }