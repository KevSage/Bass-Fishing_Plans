# apps/api/app/routes/admin.py
"""
Admin routes for managing subscribers.
Protected by simple password authentication.
"""
from __future__ import annotations

import os
import secrets
import json
from pathlib import Path
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, HTTPException, Header
from pydantic import BaseModel, EmailStr

from app.services.subscribers import SubscriberStore

router = APIRouter(prefix="/admin", tags=["admin"])

# Admin password - set via environment variable or use default
# No default: if ADMIN_PASSWORD is unset, admin routes are disabled.
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD")

def verify_admin(password: str = Header(..., alias="X-Admin-Password")):
    """Verify admin password from header."""
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=503, detail="Admin is disabled: ADMIN_PASSWORD not configured")
    if not secrets.compare_digest(password, ADMIN_PASSWORD):
        raise HTTPException(status_code=401, detail="Invalid admin password")


# =============================================================================
# MODELS
# =============================================================================

class SubscriberResponse(BaseModel):
    email: str
    active: bool
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    has_stripe: bool = False
    has_apple: bool = False


class ToggleRequest(BaseModel):
    email: str
    active: bool


class AddSubscriberRequest(BaseModel):
    email: str
    first_name: Optional[str] = ""
    last_name: Optional[str] = ""
    active: bool = True


# =============================================================================
# ROUTES
# =============================================================================

@router.get("/subscribers")
def list_subscribers(
    password: str = Header(..., alias="X-Admin-Password"),
    search: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
):
    """List all subscribers with optional search."""
    verify_admin(password)

    store = SubscriberStore()
    subscribers = store.list_all(limit=limit, offset=offset, search=search)

    return {
        "subscribers": [
            SubscriberResponse(
                email=s.email,
                active=s.active,
                first_name=s.first_name,
                last_name=s.last_name,
                has_stripe=bool(s.stripe_customer_id),
                has_apple=bool(s.apple_user_id),
            )
            for s in subscribers
        ],
        "count": len(subscribers),
    }


@router.post("/subscribers/toggle")
def toggle_subscriber(
    request: ToggleRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Toggle a subscriber's active status.

    Uses set_active_manual which sets entitlement_source='manual',
    making admin actions authoritative over Apple/web entitlements.
    """
    verify_admin(password)

    store = SubscriberStore()
    success = store.set_active_manual(request.email, request.active)

    if not success:
        raise HTTPException(status_code=404, detail="Subscriber not found")

    return {
        "success": True,
        "email": request.email,
        "active": request.active,
    }


@router.post("/subscribers/add")
def add_subscriber(
    request: AddSubscriberRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Manually add a subscriber."""
    verify_admin(password)

    store = SubscriberStore()
    store.add_manual(
        email=request.email,
        first_name=request.first_name or "",
        last_name=request.last_name or "",
        active=request.active,
    )

    return {
        "success": True,
        "email": request.email,
        "active": request.active,
    }


# =============================================================================
# LAKES MANAGEMENT
# =============================================================================

class SaveLakesRequest(BaseModel):
    lakes: List[Any]


@router.post("/lakes/save")
def save_lakes(
    request: SaveLakesRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """
    Save lakes.json to the backend data directory.

    This updates the lakes served by GET /lakes/known endpoint.
    The frontend caches this data locally for offline use.
    """
    verify_admin(password)

    # Import here to avoid circular imports
    from app.routes.lakes import get_lakes_path, invalidate_lakes_cache

    lakes_path = Path(get_lakes_path())

    # Ensure data directory exists
    lakes_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        # Keep USGS links: the Admin page rebuilds entries from a fixed field list,
        # so carry usgs_gnis_id over from the current catalog by name + state.
        from app.routes.lakes import get_known_lakes
        link_keys = ("usgs_gnis_id", "usgs_nhd_ids")
        links = {((l.get("name") or "").strip().lower(), (l.get("state") or "").strip().lower()):
                 {k: l[k] for k in link_keys if l.get(k)}
                 for l in get_known_lakes() if any(l.get(k) for k in link_keys)}
        for l in request.lakes:
            key = ((l.get("name") or "").strip().lower(), (l.get("state") or "").strip().lower())
            for k, v in links.get(key, {}).items():
                l.setdefault(k, v)

        # Durable store on Render (the server's disk is wiped on every deploy)
        from app.services.lake_catalog import LakeCatalogStore
        saved_to_db = LakeCatalogStore().save(request.lakes)

        # Also write the file: the only store locally, and a same-instance fallback
        with open(lakes_path, "w") as f:
            json.dump(request.lakes, f, indent=2)

        # Invalidate cache so next request gets fresh data
        invalidate_lakes_cache()

        return {
            "success": True,
            "count": len(request.lakes),
            "storage": "postgres" if saved_to_db else "file",
            "path": str(lakes_path),
            "message": "Lakes saved. Frontend will sync on next load.",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save lakes: {str(e)}")


class TestPushRequest(BaseModel):
    email: EmailStr


@router.post("/test-push")
async def test_push(
    request: TestPushRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Send a test push to every registered device for a user and report
    APNs config completeness (booleans only, no secrets) plus per-device results."""
    verify_admin(password)

    from app.services import notifications as n
    from app.services.device_tokens import DeviceTokenStore

    try:
        import h2  # noqa: F401
        h2_ok = True
    except ImportError:
        h2_ok = False

    service = n.NotificationService()
    config = {
        "key_id_set": bool(n.APNS_KEY_ID),
        "team_id_set": bool(n.APNS_TEAM_ID),
        "key_present": bool(service._get_apns_key()),
        "bundle_id": n.APNS_BUNDLE_ID,
        "sandbox": n.APNS_USE_SANDBOX,
        "h2_installed": h2_ok,
        "jwt_signs": bool(service._get_apns_token()),
    }

    tokens = DeviceTokenStore().get_tokens_by_email(request.email)
    results = []
    for token in tokens:
        service.last_error = None
        ok = await service.send_push_notification(
            device_token=token,
            title="Clarity test",
            body="Push notifications are working.",
            data={"type": "test"},
        )
        results.append({
            "token": token[:8] + "…",
            "sent": ok,
            "error": None if ok else service.last_error,
        })

    return {"config": config, "devices": len(tokens), "results": results}


class ReresolveCatchesRequest(BaseModel):
    email: Optional[EmailStr] = None  # omit to run for every subscriber
    dry_run: bool = True              # preview by default; set false to apply


@router.post("/reresolve-catches")
def reresolve_catches(
    request: ReresolveCatchesRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Attach unresolved catches to the lake they now match (catalog or custom).
    Preview with dry_run=true (default), then apply with dry_run=false."""
    verify_admin(password)

    from app.services.catch_reresolve import reresolve_unresolved_catches

    if request.email:
        emails = [request.email]
    else:
        emails = [s.email for s in SubscriberStore().list_all(limit=100_000, offset=0, search=None)]

    users = []
    total_attached = 0
    for email in emails:
        try:
            result = reresolve_unresolved_catches(email, dry_run=request.dry_run)
        except Exception as e:
            users.append({"email": email, "error": str(e)})
            continue
        if result["checked"]:
            users.append({"email": email, **result})
            total_attached += result["attached"]

    return {
        "dry_run": request.dry_run,
        "users_checked": len(emails),
        "catches_attached": total_attached,
        "users": users,
    }


class DeleteAccountRequest(BaseModel):
    email: str
    dry_run: bool = True              # preview what would be deleted


@router.post("/delete-account")
async def admin_delete_account(
    request: DeleteAccountRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Delete an account on request (e.g. by email to support). Preview with
    dry_run=true. Same deletion as the in-app button (services/account_deletion.py)."""
    verify_admin(password)
    from app.services.account_deletion import delete_account
    try:
        return await delete_account(request.email, dry_run=request.dry_run)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/export-account")
def admin_export_account(
    email: str,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """ZIP of everything stored for an account, for data requests sent to
    support. Same export as the in-app button (services/data_export.py)."""
    verify_admin(password)
    from app.routes.account import zip_response
    from app.services.data_export import build_zip
    return zip_response(build_zip(email))


class BackfillLakeKeysRequest(BaseModel):
    email: Optional[str] = None       # omit for every subscriber
    dry_run: bool = True              # preview by default


@router.post("/backfill-lake-keys")
def backfill_lake_keys(
    request: BackfillLakeKeysRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Give existing rows their stable lake_key (cat:/custom:/gnis:/nhd:): catches,
    favorites, sessions, waypoints, plan history. New and edited rows get one
    automatically. Preview with dry_run=true."""
    verify_admin(password)
    from app.services.lake_keys import backfill_keys

    emails = [request.email] if request.email else \
        [s.email for s in SubscriberStore().list_all(limit=100_000, offset=0, search=None)]
    return backfill_keys(emails, dry_run=request.dry_run)


class FixCatchDatesRequest(BaseModel):
    email: str                        # one account per call (review each user's report)
    dry_run: bool = True              # preview by default
    apply: str = "none"               # "standard" (one-day fixes), "ids" (exactly catch_ids), "mark" (catch_ids already right)
    catch_ids: Optional[List[str]] = None


@router.post("/fix-catch-dates")
def fix_catch_dates(
    request: FixCatchDatesRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Catches the app saved a day (or more) ahead: evening catches were stored on
    the UTC day, and each edit-and-save shifted them again (fixed in the app on
    Dec 27, 2026). Preview with dry_run=true; apply "standard" for the one-day
    fixes, and "ids" for reviewed rows. Then run /admin/backfill-catch-weather.
    Safe to re-run: corrected catches and catches saved by fixed app builds are skipped."""
    verify_admin(password)
    if request.apply not in ("none", "standard", "ids", "mark"):
        raise HTTPException(status_code=400, detail="apply must be none, standard, ids or mark")
    if not request.dry_run and request.apply == "none":
        raise HTTPException(status_code=400, detail="dry_run=false needs apply=standard, ids or mark")

    from app.services.catch_dates import fix_catch_dates as run

    return {"email": request.email, **run(request.email, dry_run=request.dry_run,
                                           apply=request.apply, catch_ids=request.catch_ids)}


class BackfillCatchWeatherRequest(BaseModel):
    email: Optional[str] = None       # one user; omit for every subscriber
    dry_run: bool = True              # preview by default; set false to apply
    limit: int = 15                   # catches per call: keep each request under the proxy timeout
    offset: int = 0                   # dry runs / water_only: page through with offset
    water_only: bool = False          # only retry missing water temps (e.g. after a lake outline upgrade)
    lake: Optional[str] = None        # water_only: limit to one lake name


@router.post("/backfill-catch-weather")
async def backfill_catch_weather(
    request: BackfillCatchWeatherRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Re-fetch weather at each catch's own date/time for catches without trusted
    weather (legacy rows may hold the day-of-import weather), and add USGS-measured
    water temps where a gauge is within 5 km. Costs ~2 OpenWeather calls per catch."""
    verify_admin(password)

    from app.services.catch_weather import backfill_catch_conditions

    if request.email:
        emails = [request.email]
    else:
        emails = [s.email for s in SubscriberStore().list_all(limit=100_000, offset=0, search=None)]

    users = []
    for email in emails:
        try:
            result = await backfill_catch_conditions(email, dry_run=request.dry_run, limit=request.limit, offset=request.offset,
                water_only=request.water_only, lake=request.lake)
        except Exception as e:
            users.append({"email": email, "error": str(e)})
            continue
        if result["checked"]:
            users.append({"email": email, **result})

    return {"dry_run": request.dry_run, "users_checked": len(emails), "users": users}


class ImportWaterIndexRequest(BaseModel):
    state: Optional[str] = None       # one state, waits for the result (~20-120 s)
    states: Optional[List[str]] = None  # several, or ["ALL"]: runs in the background


# One background import at a time (per worker); progress is also visible from the
# database through index_by_state, so the status call works on any worker.
_water_job: Dict[str, Any] = {"running": False, "queue": [], "done": [], "current": None,
                              "started_at": None, "finished_at": None}


async def _run_water_job(states: List[str]) -> None:
    import time as _t
    from app.services import water_index
    _water_job.update(running=True, queue=list(states), done=[], current=None, started_at=_t.time(), finished_at=None)
    try:
        while _water_job["queue"]:
            st = _water_job["queue"].pop(0)
            _water_job["current"] = st
            try:
                res = await water_index.import_state(st)
            except Exception as e:                      # one bad state must not stop the rest
                res = {"state": st, "error": str(e)[:300]}
            _water_job["done"].append(res)
    finally:
        _water_job.update(running=False, current=None, finished_at=_t.time())


@router.post("/import-water-index")
async def import_water_index(
    request: ImportWaterIndexRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Import every named lake/reservoir ≥ 5 acres from USGS (GNIS + NHD), plus reservoirs
    named only in the dam inventory, into the water index used by lake search.
    Safe to re-run (upserts). {"state": "GA"} waits; {"states": ["ALL"]} runs in the
    background (poll GET /admin/import-water-index/status)."""
    verify_admin(password)
    import asyncio
    from app.services import water_index
    if request.states:
        wanted = [s.upper() for s in request.states]
        states = sorted(water_index.STATE_NAMES) if "ALL" in wanted else wanted
        bad = [s for s in states if s not in water_index.STATE_NAMES]
        if bad:
            raise HTTPException(status_code=400, detail=f"unknown states {bad}")
        if _water_job["running"]:
            raise HTTPException(status_code=409, detail="an import is already running")
        asyncio.create_task(_run_water_job(states))
        return {"started": True, "states": states}
    if not request.state:
        raise HTTPException(status_code=400, detail="state or states is required")
    try:
        result = await water_index.import_state(request.state)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {**result, "index_by_state": water_index.stats()}


@router.get("/import-water-index/status")
async def import_water_index_status(password: str = Header(..., alias="X-Admin-Password")):
    verify_admin(password)
    from app.services import water_index
    counts = water_index.stats()
    return {**{k: v for k, v in _water_job.items()}, "index_by_state": counts, "total": sum(counts.values())}


class CacheShorelinesRequest(BaseModel):
    limit: int = 40                   # lakes to fetch this call (USGS is slow; re-run until remaining is 0)


@router.post("/cache-shorelines")
async def cache_shorelines(
    request: CacheShorelinesRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Fetch and cache official USGS shorelines for catalog lakes linked to USGS, so
    Lake Home heroes and My Waters draw the real shoreline. Safe to re-run."""
    verify_admin(password)
    from app.routes.lakes import get_known_lakes
    from app.services.official_water import cached_pieces, warm
    linked = [str(l["usgs_gnis_id"]) for l in get_known_lakes() if l.get("usgs_gnis_id")]
    missing = [g for g in linked if not cached_pieces(g)]
    result = await warm(missing, limit=max(1, min(request.limit, 200)))
    return {"linked": len(linked), "already_cached": len(linked) - len(missing), **result,
            "remaining": max(0, len(missing) - result["fetched"])}


class LinkCatalogRequest(BaseModel):
    dry_run: bool = True              # preview first
    approve: Optional[List[str]] = None   # catalog lake names to link even if 'uncertain'
    reject: Optional[List[str]] = None    # catalog lake names never to link


@router.post("/link-catalog-usgs")
async def link_catalog_usgs(
    request: LinkCatalogRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Link catalog lakes to USGS lakes (water index) so catches match official
    shorelines. Preview with dry_run=true; review 'uncertain' before approving."""
    verify_admin(password)
    from app.services.catalog_link import apply_links
    return await apply_links(dry_run=request.dry_run, approve=request.approve, reject=request.reject)


class MigratePhotosRequest(BaseModel):
    email: Optional[str] = None       # one user; omit for every subscriber
    dry_run: bool = True
    limit: int = 20                   # photos per call (~1 MB each); repeat until remaining == 0


@router.post("/migrate-inline-photos")
def migrate_inline_photos(
    request: MigratePhotosRequest,
    password: str = Header(..., alias="X-Admin-Password"),
):
    """Move catch photos stored inline (base64 in photo_url) to object storage."""
    verify_admin(password)
    from app.services.catches import CatchStore
    from app.services.storage import externalize_photo

    store = CatchStore()
    emails = [request.email] if request.email else [
        s.email for s in SubscriberStore().list_all(limit=100_000, offset=0, search=None)]
    moved, failed, remaining, inline_mb = 0, 0, 0, 0.0
    for email in emails:
        inline = [c for c in store.list_by_user(email, limit=10_000)
                  if (c.photo_url or "").startswith("data:image/")]
        inline_mb += sum(len(c.photo_url) for c in inline) / 1e6
        for c in inline:
            if request.dry_run or moved + failed >= request.limit:
                remaining += 1
                continue
            url = externalize_photo(c.photo_url)
            if url != c.photo_url:
                store.update(c.id, email, photo_url=url)
                moved += 1
            else:
                failed += 1
                remaining += 1
    return {"dry_run": request.dry_run, "moved": moved, "failed": failed,
            "remaining": remaining, "inline_mb_before": round(inline_mb, 1)}
@router.get("/auth-legacy")
def auth_legacy(password: str = Header(..., alias="X-Admin-Password")):
    """Requests still arriving without a session token (older app builds), by route,
    since this server instance started. Enforce (MOBILE_AUTH_ENFORCE=1) when quiet."""
    verify_admin(password)
    from app.services.session_tokens import legacy_stats
    return legacy_stats()


class DeleteCustomLakeRequest(BaseModel):
    email: str
    lake_id: str
    dry_run: bool = True


@router.post("/delete-custom-lake")
def delete_custom_lake_admin(request: DeleteCustomLakeRequest, password: str = Header(..., alias="X-Admin-Password")):
    """Delete an angler's drawn lake (e.g. a duplicate of a catalog lake). Refuses while any
    catch, waypoint or saved-water entry still points to it. dry_run (default) only reports."""
    verify_admin(password)
    from app.services.catches import CatchStore
    from app.services.custom_lakes import CustomLakeStore
    from app.services.user_lakes import UserLakeStore
    from app.services.waypoints import WaypointStore

    email = request.email.lower().strip()
    store = CustomLakeStore()
    lake = store.get(request.lake_id, email)
    if not lake:
        raise HTTPException(status_code=404, detail="no such drawn lake for this account")
    key = f"custom:{lake.id}"
    catches = [c for c in CatchStore().list_by_user(email, limit=10_000)
               if c.lake_key == key or (c.lake_type == "custom" and c.lake_id == lake.id)]
    waypoints = [w for w in WaypointStore().list(email) if w.get("lake_key") == key or w.get("lake_id") == lake.id]
    saved = [f for f in UserLakeStore().list_by_user(email) if f.lake_type == "custom" and f.lake_id == lake.id]
    blockers = {"catches": len(catches), "waypoints": len(waypoints), "saved": len(saved), "catch_count": lake.catch_count}
    ok = not catches and not waypoints and not saved and not lake.catch_count
    result = {"lake_id": lake.id, "name": lake.name, "dry_run": request.dry_run, "would_delete": ok, "blockers": blockers}
    if ok and not request.dry_run:
        result["deleted"] = store.delete(lake.id, email)
    return result
