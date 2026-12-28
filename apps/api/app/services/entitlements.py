# apps/api/app/services/entitlements.py
"""One rule for "is this account Pro right now": FREE_MODE (beta) or an active subscription."""

from __future__ import annotations

import os


def is_pro(email: str) -> bool:
    if os.getenv("FREE_MODE", "false").lower() == "true":
        return True
    try:
        from app.services.subscribers import SubscriberStore
        return bool(SubscriberStore().is_active(email))
    except Exception:
        return False
