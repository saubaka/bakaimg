"""The first-run guard: until a superadministrator exists, every page leads to the setup screen."""

from __future__ import annotations

import time

from flask import current_app
from sqlalchemy.exc import SQLAlchemyError

from app.extensions import db

_CACHE_SECONDS = 5
_cache: dict[str, tuple[float, bool]] = {}


def setup_needed() -> bool:
    """True while no active superadministrator exists; SETUP_REQUIRED=False skips the guard."""
    if not current_app.config.get("SETUP_REQUIRED", True):
        return False
    from app.services.admin_bootstrap import setup_required

    key = current_app.instance_path
    cached = _cache.get(key)
    now = time.monotonic()
    if cached and now - cached[0] < _CACHE_SECONDS:
        return cached[1]
    try:
        needed = bool(setup_required())
    except SQLAlchemyError:
        db.session.rollback()
        return False
    _cache[key] = (now, needed)
    return needed


def forget_setup_state() -> None:
    """Drop the cached answer right after the state changes."""
    _cache.pop(current_app.instance_path, None)
