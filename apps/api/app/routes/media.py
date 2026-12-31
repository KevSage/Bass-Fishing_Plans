# apps/api/app/routes/media.py
"""
Catch Highlights endpoints (services/catch_media.py).

  POST /mobile-auth/media/upload            Reserve a clip (Pro) or an extra photo (free, up to
                                            six photos per catch with the primary) on a catch;
                                            presigned PUTs. Retries return the same item (the
                                            app makes the media id).
  POST /mobile-auth/media/{id}/confirm      After the upload: the server reads the MP4's
                                            duration and size and accepts it or refuses it.
  POST /mobile-auth/media/list              Ready clips for catches or a lake (signed links).
  POST /mobile-auth/media/{id}/feature      Feature one clip on its lake (Lake Home tile).
  POST /mobile-auth/media/{id}/delete       Remove a clip or photo and its files.
  POST /mobile-auth/media/cover             Choose the item that leads a catch (or none: the
                                            primary photo leads).

Every route is owner-only. Adding needs Pro; watching, featuring and deleting clips
already added don't (Kevin, Dec 28 2026: lapsed Pro keeps its videos).
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from app.services import catch_media as cm
from app.services.session_tokens import authenticated_email

router = APIRouter(tags=["media"])

PRO_REQUIRED = {"code": "pro_required", "message": "Catch Highlights are part of Clarity Pro."}


class Owner(BaseModel):
    email: Optional[str] = None
    user_id: Optional[str] = None


class UploadRequest(Owner):
    media_id: str
    catch_id: Optional[str] = None
    catch_client_id: Optional[str] = None     # a catch saved offline: matched once it reaches the server
    kind: str = "video"
    bytes: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    trim_start_s: Optional[float] = None
    trim_end_s: Optional[float] = None
    cover_s: Optional[float] = None
    audio: bool = True
    source_capture_at: Optional[str] = None


class ListRequest(Owner):
    catch_ids: Optional[List[str]] = None
    lake_key: Optional[str] = None


class FeatureRequest(Owner):
    on: bool = True


class CoverRequest(Owner):
    catch_id: str
    media_id: Optional[str] = None

PHOTO_LIMIT = {"code": "photo_limit", "message": "A catch can have up to six photos. Remove one to add another."}


def _catch_dict(c) -> Dict[str, Any]:
    from dataclasses import asdict
    return asdict(c)


def _objects():
    from app.services.storage import StorageService
    svc = StorageService()
    if not svc.s3:
        raise HTTPException(status_code=503, detail="Media storage isn't configured.")
    return svc


def _remove_objects(row: Dict[str, Any]) -> None:
    try:
        svc = _objects()
        keys = [k for k in (row.get("storage_key"), row.get("poster_key")) if k]
        if keys:
            svc.s3.delete_objects(Bucket=svc.bucket_name, Delete={"Objects": [{"Key": k} for k in keys], "Quiet": True})
    except Exception as e:  # the row goes either way; an orphaned object is private
        print(f"[media] delete objects failed for {row.get('id')}: {type(e).__name__}")


@router.post("/mobile-auth/media/upload")
async def reserve_upload(body: UploadRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    from app.services.entitlements import is_pro
    from app.services.catches import CatchStore
    from app.services.storage import presign_put

    if not cm.MEDIA_ID_RE.match(body.media_id or ""):
        raise HTTPException(status_code=400, detail="Bad media id.")
    if body.kind not in cm.KINDS:
        raise HTTPException(status_code=400, detail="Only videos and photos can be added here.")
    photo = body.kind == "photo"
    if not photo and body.bytes is not None and body.bytes > cm.MAX_VIDEO_BYTES:
        raise HTTPException(status_code=413, detail="This clip is too large. Trim it to 30 seconds or less.")
    if photo and body.bytes is not None and body.bytes > cm.MAX_PHOTO_BYTES:
        raise HTTPException(status_code=413, detail="This photo is too large.")
    store = cm.MediaStore()
    if store.exists_for_other(owner, body.media_id):
        raise HTTPException(status_code=409, detail="Bad media id.")
    existing = store.get(owner, body.media_id)
    if existing and existing["status"] == "ready":
        return {"media_id": body.media_id, "status": "ready", "item": cm.public_item(existing)}
    if not existing and not photo and not is_pro(owner):     # extra photos are free
        raise HTTPException(status_code=403, detail=PRO_REQUIRED)

    catches = CatchStore()
    catch = None
    if body.catch_id:
        catch = catches.get(body.catch_id, owner)
    if not catch and body.catch_client_id:
        cid = catches.find_by_client_id(owner.lower().strip(), body.catch_client_id)
        catch = catches.get(cid, owner) if cid else None
    if not catch and not existing:
        raise HTTPException(status_code=409, detail={"code": "catch_not_saved",
                                                     "message": "The catch hasn't reached Clarity yet. The clip will upload after it does."})
    if not existing and photo:
        room = cm.MAX_PHOTOS_PER_CATCH - (1 if catch.photo_url else 0)
        if store.photo_count(owner, catch.id) >= room:
            raise HTTPException(status_code=409, detail=PHOTO_LIMIT)
    row = existing or store.create_pending(owner, body.media_id, catch.id, body.kind, body.model_dump())
    up = presign_put(row["storage_key"], "image/jpeg" if row["kind"] == "photo" else "video/mp4")
    poster = presign_put(row["poster_key"], "image/jpeg") if row.get("poster_key") else None
    if not up:
        raise HTTPException(status_code=503, detail="Media storage isn't configured.")
    return {"media_id": row["id"], "catch_id": row["catch_id"], "status": row["status"],
            "upload_url": up, "poster_upload_url": poster, "max_seconds": cm.MAX_SECONDS}


def _confirm_photo(store, owner: str, row: Dict[str, Any], svc) -> Dict[str, Any]:
    """A photo is accepted when its file is a JPEG of a sensible size."""
    try:
        head = svc.s3.head_object(Bucket=svc.bucket_name, Key=row["storage_key"])
    except Exception:
        raise HTTPException(status_code=409, detail={"code": "not_uploaded", "message": "The photo hasn't finished uploading."})
    size = int(head.get("ContentLength") or 0)
    try:
        start = svc.s3.get_object(Bucket=svc.bucket_name, Key=row["storage_key"], Range="bytes=0-15")["Body"].read()
    except Exception:
        start = b""
    if size <= 0 or size > cm.MAX_PHOTO_BYTES or not cm.is_jpeg(start):
        _remove_objects(row)
        store.update(owner, row["id"], status="failed")
        raise HTTPException(status_code=422, detail="Clarity couldn't read this photo.")
    return store.update(owner, row["id"], status="ready", bytes=size)


@router.post("/mobile-auth/media/{media_id}/confirm")
async def confirm_upload(media_id: str, body: Owner, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    store = cm.MediaStore()
    row = store.get(owner, media_id)
    if not row:
        raise HTTPException(status_code=404, detail="Clip not found.")
    if row["status"] == "ready":
        return {"item": cm.public_item(row)}
    svc = _objects()
    if row["kind"] == "photo":
        return {"item": cm.public_item(_confirm_photo(store, owner, row, svc))}
    try:
        head = svc.s3.head_object(Bucket=svc.bucket_name, Key=row["storage_key"])
    except Exception:
        raise HTTPException(status_code=409, detail={"code": "not_uploaded", "message": "The clip hasn't finished uploading."})
    size = int(head.get("ContentLength") or 0)

    def refuse(code: int, msg: str):
        _remove_objects(row)
        store.update(owner, media_id, status="failed")
        raise HTTPException(status_code=code, detail=msg)

    if size <= 0 or size > cm.MAX_VIDEO_BYTES:
        refuse(413, "This clip is too large. Trim it to 30 seconds or less.")

    def get_range(a: int, b: int) -> bytes:
        return svc.s3.get_object(Bucket=svc.bucket_name, Key=row["storage_key"], Range=f"bytes={a}-{b}")["Body"].read()

    try:
        duration = cm.read_duration(get_range, size)
    except Exception:
        duration = None
    if duration is None:
        refuse(422, "Clarity couldn't read this video.")
    if duration > cm.MAX_SECONDS + cm.DURATION_SLACK_S:
        refuse(422, "Highlights can be up to 30 seconds. Trim this clip and try again.")
    poster_ok = False
    if row.get("poster_key"):
        try:
            ph = svc.s3.head_object(Bucket=svc.bucket_name, Key=row["poster_key"])
            poster_ok = 0 < int(ph.get("ContentLength") or 0) <= cm.MAX_POSTER_BYTES
        except Exception:
            poster_ok = False
    row = store.update(owner, media_id, status="ready", duration_s=round(duration, 2), bytes=size)
    if not poster_ok:
        store._q("UPDATE catch_media SET poster_key = NULL WHERE id = ? AND email = ?", (media_id, owner.lower().strip()))
        row = store.get(owner, media_id)
    return {"item": cm.public_item(row)}


@router.post("/mobile-auth/media/list")
async def list_media(body: ListRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    from app.services.catches import CatchStore
    catches = CatchStore()
    if body.lake_key:
        mine = catches.list_by_user(owner, limit=10_000, lake_key=body.lake_key)
    elif body.catch_ids:
        mine = [c for cid in body.catch_ids[:500] if (c := catches.get(cid, owner))]
    else:
        mine = catches.list_by_user(owner, limit=10_000)
    by_id = {c.id: _catch_dict(c) for c in mine}
    rows = cm.MediaStore().for_catches(owner, list(by_id))
    items = [cm.public_item(r, by_id.get(r["catch_id"])) for r in rows]
    featured = next((i for i in items if i["featured"]), None)
    return {"items": items, "featured_id": featured["id"] if featured else None}


@router.post("/mobile-auth/media/{media_id}/feature")
async def feature_media(media_id: str, body: FeatureRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    from app.services.catches import CatchStore
    store = cm.MediaStore()
    row = store.get(owner, media_id)
    if not row or row["status"] != "ready" or row["kind"] != "video":
        raise HTTPException(status_code=404, detail="Clip not found.")
    if body.on:
        # One featured clip per lake: un-feature the angler's others on the same water
        catches = CatchStore()
        c = catches.get(row["catch_id"], owner)
        same = [x.id for x in catches.list_by_user(owner, limit=10_000)
                if c and ((c.lake_key and x.lake_key == c.lake_key) or (not c.lake_key and x.lake_name == c.lake_name))]
        for other in store.for_catches(owner, same or [row["catch_id"]]):
            if other["featured"] and other["id"] != media_id:
                store.update(owner, other["id"], featured=0)
    row = store.update(owner, media_id, featured=1 if body.on else 0)
    return {"item": cm.public_item(row)}


@router.post("/mobile-auth/media/cover")
async def set_cover(body: CoverRequest, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    from app.services.catches import CatchStore
    if not CatchStore().get(body.catch_id, owner):
        raise HTTPException(status_code=404, detail="Catch not found.")
    store = cm.MediaStore()
    if body.media_id:
        row = store.get(owner, body.media_id)
        if not row or row["catch_id"] != body.catch_id or row["status"] != "ready":
            raise HTTPException(status_code=404, detail="That photo or clip isn't on this catch.")
    store.set_cover(owner, body.catch_id, body.media_id)
    return {"catch_id": body.catch_id, "cover_id": body.media_id}


@router.post("/mobile-auth/media/{media_id}/delete")
async def delete_media(media_id: str, body: Owner, authorization: Optional[str] = Header(None)):
    owner = await authenticated_email(body.email, authorization, "media")
    row = cm.MediaStore().delete(owner, media_id)
    if not row:
        return {"deleted": False}
    _remove_objects(row)
    return {"deleted": True}


def delete_media_for_catch(owner: str, catch_id: str) -> int:
    """Remove a deleted catch's clips and files (best effort)."""
    try:
        store = cm.MediaStore()
        rows = store.for_catches(owner, [catch_id], ready_only=False)
        for r in rows:
            store.delete(owner, r["id"])
            _remove_objects(r)
        return len(rows)
    except Exception as e:
        print(f"[media] cleanup for deleted catch failed: {type(e).__name__}")
        return 0
