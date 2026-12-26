"""Session authentication for desktop loopback mode and cloud signed-cookie guest/user mode."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import deque
from typing import Dict

from app.core.config import config

SESSION_HEADER_NAME = "X-Omni-Session"
SESSION_COOKIE_NAME = "omni_session"
CLOUD_SESSION_COOKIE_NAME = "omni_guest"

_COOKIE_TTL_SECONDS = 12 * 3600
_TICKET_TTL_SECONDS = 300
_MAX_ACTIVE_COOKIES = 64
_MAX_ACTIVE_TICKETS = 256

CLOUD_COOKIE_TTL_SECONDS = 7 * 24 * 3600
_CLOUD_COOKIE_REFRESH_AFTER_SECONDS = 24 * 3600
_OWNER_ID_RE = re.compile(r"^(?:guest|user):[a-zA-Z0-9_-]{8,64}$")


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


class CloudGuestAuth:
    """Stateless HMAC-SHA256 signed session tokens supporting guest:<id> now and user:<id> later."""

    def _sign(self, payload: str) -> str:
        secret = config.effective_cloud_secret().encode("utf-8")
        return hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()[:32]

    def issue_token(self, owner_id: str | None = None) -> tuple[str, str]:
        owner = owner_id or f"guest:{secrets.token_hex(12)}"
        if not _OWNER_ID_RE.fullmatch(owner):
            raise ValueError("invalid owner_id format")
        issued_ts = int(time.time())
        payload = f"{owner}.{issued_ts}"
        sig = self._sign(payload)
        return owner, f"{payload}.{sig}"

    def verify_token(self, token: str | None) -> tuple[str, bool] | None:
        """Verify signed token; return (owner_id, should_refresh) or None if invalid/expired."""
        if not token or token.count(".") != 2:
            return None
        owner, ts_raw, sig = token.split(".", 2)
        if not _OWNER_ID_RE.fullmatch(owner) or not ts_raw.isascii() or not ts_raw.isdecimal():
            return None
        if len(sig) != 32:
            return None
        expected_sig = self._sign(f"{owner}.{ts_raw}")
        if not hmac.compare_digest(sig, expected_sig):
            return None
        now = int(time.time())
        issued_ts = int(ts_raw)
        if issued_ts > now + 300:
            return None
        age = now - issued_ts
        if age > CLOUD_COOKIE_TTL_SECONDS:
            return None
        return owner, age >= _CLOUD_COOKIE_REFRESH_AFTER_SECONDS


class CloudRateLimiter:
    """Bounded in-memory sliding-window rate limiter for cloud mutating requests."""

    _WINDOW_SECONDS = 60.0
    _MAX_BUCKETS = 4096

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, deque[float]] = {}

    def allow(self, key: str, limit_per_minute: int) -> bool:
        limit = max(1, int(limit_per_minute))
        now = time.monotonic()
        cutoff = now - self._WINDOW_SECONDS
        with self._lock:
            if len(self._buckets) >= self._MAX_BUCKETS and key not in self._buckets:
                stale = [
                    k for k, dq in self._buckets.items()
                    if not dq or dq[-1] <= cutoff
                ]
                for k in stale:
                    self._buckets.pop(k, None)
                if len(self._buckets) >= self._MAX_BUCKETS:
                    oldest_key = min(
                        self._buckets.items(),
                        key=lambda kv: kv[1][-1] if kv[1] else 0.0,
                    )[0]
                    self._buckets.pop(oldest_key, None)

            dq = self._buckets.get(key)
            if dq is None:
                dq = deque()
                self._buckets[key] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                return False
            dq.append(now)
            return True

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


auth_manager = DesktopAuthManager()
cloud_auth = CloudGuestAuth()
cloud_rate_limiter = CloudRateLimiter()
