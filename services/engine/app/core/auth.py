"""Desktop session authentication: per-launch token verification, HttpOnly cookies, and scoped short-lived tickets."""

from __future__ import annotations

import hmac
import secrets
import threading
import time
from typing import Dict

from app.core.config import config

SESSION_HEADER_NAME = "X-Omni-Session"
SESSION_COOKIE_NAME = "omni_session"

_COOKIE_TTL_SECONDS = 12 * 3600
_TICKET_TTL_SECONDS = 300
_MAX_ACTIVE_COOKIES = 64
_MAX_ACTIVE_TICKETS = 256


class DesktopAuthManager:
    """In-memory session cookie and scoped media ticket registry bound to this engine process."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cookies: Dict[str, float] = {}
        # ticket -> (path_prefix, expires_at)
        self._tickets: Dict[str, tuple[str, float]] = {}

    def verify_token(self, candidate: str | None) -> bool:
        expected = config.session_token
        if not candidate or not expected:
            return False
        return hmac.compare_digest(candidate, expected)

    def _prune_locked(self, now: float) -> None:
        self._cookies = {k: exp for k, exp in self._cookies.items() if exp > now}
        self._tickets = {k: v for k, v in self._tickets.items() if v[1] > now}

    def issue_cookie(self) -> str:
        now = time.monotonic()
        cookie_id = secrets.token_urlsafe(32)
        with self._lock:
            self._prune_locked(now)
            if len(self._cookies) >= _MAX_ACTIVE_COOKIES:
                oldest = min(self._cookies.items(), key=lambda kv: kv[1])[0]
                self._cookies.pop(oldest, None)
            self._cookies[cookie_id] = now + _COOKIE_TTL_SECONDS
        return cookie_id

    def verify_cookie(self, candidate: str | None) -> bool:
        if not candidate:
            return False
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            for cookie_id, exp in self._cookies.items():
                if exp > now and hmac.compare_digest(candidate, cookie_id):
                    # Sliding expiration while session is actively used
                    self._cookies[cookie_id] = now + _COOKIE_TTL_SECONDS
                    return True
        return False

    def issue_scoped_ticket(self, path_prefix: str, ttl_seconds: int = _TICKET_TTL_SECONDS) -> tuple[str, int]:
        if not path_prefix.startswith("/api/v1/"):
            raise ValueError("ticket scope must target /api/v1/")
        now = time.monotonic()
        ttl = max(10, min(600, int(ttl_seconds)))
        ticket = secrets.token_urlsafe(24)
        with self._lock:
            self._prune_locked(now)
            if len(self._tickets) >= _MAX_ACTIVE_TICKETS:
                oldest = min(self._tickets.items(), key=lambda kv: kv[1][1])[0]
                self._tickets.pop(oldest, None)
            self._tickets[ticket] = (path_prefix, now + ttl)
        return ticket, ttl

    def verify_scoped_ticket(self, candidate: str | None, request_path: str) -> bool:
        if not candidate:
            return False
        # Explicitly forbid passing the long-term session_token as a URL ticket
        if self.verify_token(candidate):
            return False
        now = time.monotonic()
        with self._lock:
            self._prune_locked(now)
            for ticket, (prefix, exp) in self._tickets.items():
                if exp > now and hmac.compare_digest(candidate, ticket):
                    return request_path == prefix
        return False

    def clear_all(self) -> None:
        with self._lock:
            self._cookies.clear()
            self._tickets.clear()


auth_manager = DesktopAuthManager()
