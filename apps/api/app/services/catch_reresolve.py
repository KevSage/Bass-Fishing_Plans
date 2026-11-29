# apps/api/app/services/catch_reresolve.py
"""
Attach previously unresolved catches to the lake they fall in.

Catches saved while a lake couldn't be matched (no catalog lake nearby, a
custom lake without a saved outline, or the old matching bugs) were stored
with lake_type='unresolved' and a placeholder name like "Unknown Water".
This re-runs the same matching used for new catches (catalog first, then the
user's custom lakes) and updates the ones that now match.

Runs automatically after a user creates a custom lake or saves its outline,
and on demand for one or all users via POST /admin/reresolve-catches.
"""

from __future__ import annotations

from typing import Dict, List, Optional

from app.services.catches import CatchStore
from app.services.custom_lakes import CustomLakeStore

MAX_CATCHES_PER_USER = 10_000


def _resolve(email: str, lat: float, lng: float, custom_store: CustomLakeStore) -> Optional[Dict]:
    from app.routes.lakes import find_known_lake_by_proximity

    known = find_known_lake_by_proximity(lat, lng, 1.0)
    if known:
        return {
            "lake_type": "known",
            "lake_id": known.get("id") or known.get("name"),
            "lake_name": known.get("name"),
            "city": known.get("city"),
            "state": known.get("state"),
        }
    custom = custom_store.find_by_proximity(email, lat, lng, 1.0)
    if custom:
        return {
            "lake_type": "custom",
            "lake_id": custom.id,
            "lake_name": custom.name,
            "city": custom.city,
            "state": custom.state,
        }
    return None


def reresolve_unresolved_catches(email: str, dry_run: bool = False) -> Dict:
    """Returns {checked, attached, changes: [{catch_id, date, from, to}]}."""
    catch_store = CatchStore()
    custom_store = CustomLakeStore()

    catches = catch_store.list_by_user(email, limit=MAX_CATCHES_PER_USER)
    unresolved = [c for c in catches if (c.lake_type or "unresolved") == "unresolved"]

    changes: List[Dict] = []
    for c in unresolved:
        if c.lat is None or c.lng is None:
            continue
        match = _resolve(email, float(c.lat), float(c.lng), custom_store)
        if not match:
            continue
        changes.append({
            "catch_id": c.id,
            "date": c.date,
            "from": c.lake_name,
            "to": match["lake_name"],
            "lake_type": match["lake_type"],
        })
        if dry_run:
            continue
        updates = {k: v for k, v in match.items() if v is not None}
        catch_store.update(c.id, email, **updates)
        if match["lake_type"] == "custom":
            custom_store.increment_catch_count(match["lake_id"], email)

    if changes and not dry_run:
        print(f"[Reresolve] {email}: attached {len(changes)} of {len(unresolved)} unresolved catches")

    return {"checked": len(unresolved), "attached": len(changes), "dry_run": dry_run, "changes": changes}


def reresolve_quietly(email: str) -> None:
    """Best-effort hook for lake create/outline save; never breaks the caller."""
    try:
        reresolve_unresolved_catches(email)
    except Exception as e:
        print(f"[Reresolve] skipped for {email}: {e}")
    try:
        from app.services.fishing_sessions import reresolve_unidentified_sessions
        reresolve_unidentified_sessions(email)   # name unidentified Finder sessions too
    except Exception as e:
        print(f"[Reresolve] sessions skipped for {email}: {e}")
