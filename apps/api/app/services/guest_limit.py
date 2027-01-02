# app/services/guest_limit.py
"""
A request limit for the one route that answers without an account (GET /guest/lake-home).

Two sliding windows kept in memory: one per address, and one for all guests together so a
script spread over many addresses can't run up the weather bill. Generous on purpose: phones
on one mobile network share an address. Nothing is stored or logged.
"""

from __future__ import annotations

import time
from collections import deque
from typing import Deque, Dict

from fastapi import HTTPException, Request

WINDOW_S = 600
PER_ADDRESS = 120
ALL_GUESTS = 3000
MAX_ADDRESSES = 5000


def address_of(request: Request) -> str:
    """The caller's address. Render sits behind Cloudflare, which sets cf-connecting-ip itself;
    x-forwarded-for starts with whatever the caller sent, so it isn't used."""
    return request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "unknown")


class GuestLimit:
    def __init__(self, per_address: int = PER_ADDRESS, total: int = ALL_GUESTS, window_s: int = WINDOW_S):
        self.per_address, self.total, self.window_s = per_address, total, window_s
        self._by: Dict[str, Deque[float]] = {}
        self._all: Deque[float] = deque()

    def _trim(self, q: Deque[float], now: float) -> None:
        while q and now - q[0] >= self.window_s:
            q.popleft()

    def check(self, request: Request) -> None:
        now = time.monotonic()
        who = address_of(request)
        mine = self._by.setdefault(who, deque())
        self._trim(mine, now)
        self._trim(self._all, now)
        if len(mine) >= self.per_address or len(self._all) >= self.total:
            raise HTTPException(status_code=429, detail="Too many requests. Try again in a few minutes.",
                                headers={"Retry-After": "120"})
        mine.append(now)
        self._all.append(now)
        if len(self._by) > MAX_ADDRESSES:      # bound memory: drop addresses with nothing recent
            for k in [k for k, q in self._by.items() if not q or now - q[-1] >= self.window_s]:
                self._by.pop(k, None)
