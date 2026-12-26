"""Request-scoped owner identity context for unified desktop/cloud isolation."""

from __future__ import annotations

import hashlib
from contextvars import ContextVar

DEFAULT_DESKTOP_OWNER = "desktop:local"

current_owner_id: ContextVar[str] = ContextVar("omni_owner_id", default=DEFAULT_DESKTOP_OWNER)


def get_current_owner_id() -> str:
    """Return the active request owner id (always 'desktop:local' outside cloud mode)."""
    from app.core.config import config

    if not config.is_cloud_mode:
        return DEFAULT_DESKTOP_OWNER
    owner = current_owner_id.get()
    return owner or DEFAULT_DESKTOP_OWNER


def owner_slug(owner_id: str) -> str:
    """Derive a safe, fixed-length filesystem slug from an owner_id (zero path-traversal risk)."""
    normalized = (owner_id or DEFAULT_DESKTOP_OWNER).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:24]
