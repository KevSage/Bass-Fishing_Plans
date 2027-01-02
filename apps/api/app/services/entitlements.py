# apps/api/app/services/entitlements.py
"""One rule for "is this account Pro right now": FREE_MODE (beta) or an active subscription.
An App Store subscription must also be unexpired and not refunded, as /mobile-auth/status says."""

from __future__ import annotations

import os


def is_pro(email: str) -> bool:
    if os.getenv("FREE_MODE", "false").lower() == "true":
        return True
    try:
        from app.services.subscribers import SubscriberStore
        store = SubscriberStore()
        sub = store.get(email)
        if not sub or not sub.active:
            return False
        if sub.entitlement_source == "apple":
            return bool(store.get_apple_subscription_status(email).get("is_member"))
        return True
    except Exception:
        return False


PRO_REQUIRED = "pro_required"
