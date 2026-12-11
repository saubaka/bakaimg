"""Safe, one-time superadministrator bootstrap and credential reset.

The site is "uninitialised" while no active superadministrator exists. The first-run page
creates one atomically; a one-time setup code (issued on the server) protects remote and
production setups.
"""

from __future__ import annotations

import hashlib
import ipaddress
import secrets
from datetime import UTC, datetime, timedelta

from flask import current_app, request

from app.extensions import db
from app.models import (
    ApiToken,
    GatewayIdentitySession,
    LoginLog,
    Role,
    SiteSetting,
    User,
    UserSession,
)
from app.security import normalize_username, validate_admin_password
from app.services.identity import active_superadmin_count, sync_identity_foundation
from app.services.operations import create_backup, verify_backup

STATE_KEY = "admin_bootstrap_state"
TOKEN_HASH_KEY = "admin_bootstrap_token_hash"
TOKEN_EXPIRES_KEY = "admin_bootstrap_token_expires_at"


class AdminBootstrapError(RuntimeError):
    """Raised when setup is unavailable or supplied credentials are unsafe."""


def setup_required() -> bool:
    return active_superadmin_count() == 0


def setup_code_required() -> bool:
    """Keep loopback development simple while protecting remote/production setup."""

    if current_app.config.get("TESTING"):
        return False
    if str(current_app.config.get("ENV_NAME", "development")) == "production":
        return True
    try:
        return not ipaddress.ip_address(request.remote_addr or "").is_loopback
    except ValueError:
        return True


def issue_setup_code(*, lifetime_minutes: int = 30) -> str:
    if not setup_required():
        raise AdminBootstrapError("已有可登录管理员，不能签发初始化口令。")
    raw = secrets.token_urlsafe(18)
    _set(STATE_KEY, "setup-required")
    _set(TOKEN_HASH_KEY, _hash(raw))
    _set(TOKEN_EXPIRES_KEY, (datetime.now(UTC) + timedelta(minutes=lifetime_minutes)).isoformat())
    db.session.commit()
    return raw


def initialize_superadmin(
    username: str,
    display_name: str,
    password: str,
    *,
    setup_code: str = "",
    require_code: bool,
) -> User:
    """Atomically create the only administrator while the site is still uninitialised."""

    normalized = normalize_username(username)
    # The setup page does not ask for an address; the account gets a reserved placeholder
    # that the administrator can replace later in the user editor.
    address = f"{normalized}@admin.invalid"
    validate_admin_password(password, normalized)
    if not display_name.strip():
        raise AdminBootstrapError("显示名称不能为空。")

    # A harmless write takes SQLite's writer lock before the invariant is checked.
    _set(STATE_KEY, "initializing")
    db.session.flush()
    if not setup_required():
        db.session.rollback()
        raise AdminBootstrapError("管理员已经完成初始化，请直接登录。")
    if require_code and not _valid_code(setup_code):
        db.session.rollback()
        raise AdminBootstrapError("初始化口令无效或已经过期。")

    sync_identity_foundation()
    role = db.session.scalar(db.select(Role).where(Role.code == "superadmin"))
    if role is None:
        db.session.rollback()
        raise AdminBootstrapError("内置角色初始化失败，请稍后再试。")
    conflict = db.session.scalar(
        db.select(User).where(db.or_(User.username == normalized, User.email == address))
    )
    if conflict is not None:
        db.session.rollback()
        raise AdminBootstrapError("该用户名或邮箱已经存在，请更换后重试。")
    user = User(
        username=normalized,
        email=address,
        display_name=display_name.strip()[:80],
        status="active",
        roles=[role],
    )
    user.set_password(password)
    db.session.add(user)
    db.session.flush()
    _set(STATE_KEY, "ready")
    _set(TOKEN_HASH_KEY, "")
    _set(TOKEN_EXPIRES_KEY, "")
    db.session.commit()
    return user


def reset_superadmin_credentials() -> tuple[str, str]:
    """Back up the site and retire every administrator account.

    Ordinary member accounts are untouched. Former administrators stay as disabled,
    anonymised rows so every historical foreign key remains valid.
    """

    report = create_backup()
    verify_backup(report.archive_name)

    administrators = [
        user
        for user in db.session.scalars(db.select(User).order_by(User.id)).unique()
        if user.has_role("superadmin")
    ]
    ids = {user.id for user in administrators}
    if ids:
        db.session.execute(db.delete(LoginLog).where(LoginLog.user_id.in_(ids)))
        db.session.execute(db.delete(UserSession).where(UserSession.user_id.in_(ids)))
        db.session.execute(db.delete(ApiToken).where(ApiToken.user_id.in_(ids)))
        db.session.execute(
            db.delete(GatewayIdentitySession).where(GatewayIdentitySession.linked_user_id.in_(ids))
        )
    for user in administrators:
        user.roles = []
        user.username = f"retired-admin-{user.id}-{secrets.token_hex(5)}"
        user.email = f"retired-admin-{user.id}-{secrets.token_hex(4)}@invalid.example"
        user.display_name = "已停用管理员"
        user.status = "disabled"
        user.gateway_subject = None
        user.set_password(secrets.token_urlsafe(48))
        user.last_login_at = None
    _set(STATE_KEY, "setup-required")
    db.session.commit()
    raw_code = issue_setup_code()
    return report.archive_name, raw_code


def _valid_code(raw: str) -> bool:
    stored = _get(TOKEN_HASH_KEY)
    expires = _get(TOKEN_EXPIRES_KEY)
    if not stored or not expires or not secrets.compare_digest(stored, _hash(raw.strip())):
        return False
    try:
        expiry = datetime.fromisoformat(expires)
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=UTC)
    except ValueError:
        return False
    return expiry > datetime.now(UTC)


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _get(key: str) -> str:
    row = db.session.scalar(db.select(SiteSetting).where(SiteSetting.key == key))
    return row.value if row else ""


def _set(key: str, value: str) -> None:
    row = db.session.scalar(db.select(SiteSetting).where(SiteSetting.key == key))
    if row is None:
        db.session.add(SiteSetting(key=key, value=value))
    else:
        row.value = value
