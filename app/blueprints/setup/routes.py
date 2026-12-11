"""The first-run initialisation page (a faithful port of the one-time administrator guide)."""

from __future__ import annotations

from flask import current_app, flash, jsonify, make_response, redirect, render_template, url_for
from flask_login import current_user

from app.blueprints.setup import setup_bp
from app.extensions import db
from app.forms import SuperadminSetupForm
from app.security import record_audit
from app.services.admin_bootstrap import (
    AdminBootstrapError,
    initialize_superadmin,
    setup_code_required,
)
from app.services.auth import establish_session, log_login
from app.services.human_check import issue_human_check, verify_human_check
from app.services.setup import forget_setup_state, setup_needed

SCOPE = "admin-setup"
TARGET = "superadmin"


def _page(form: SuperadminSetupForm, code_required: bool):
    challenge = issue_human_check(SCOPE, TARGET)
    form.human_nonce.data = challenge.nonce
    # The picture changes on every render, so the old answer is stale.
    form.human_answer.data = ""
    response = make_response(
        render_template(
            "setup/index.html",
            form=form,
            human_challenge=challenge,
            setup_code_required=code_required,
        )
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@setup_bp.route("/", methods=["GET", "POST"])
def index():
    if not setup_needed():
        return redirect(url_for("public.home"))
    form = SuperadminSetupForm()
    code_required = setup_code_required()
    form_valid = form.validate_on_submit()
    challenge_ok = False
    if form_valid:
        challenge_ok = verify_human_check(
            SCOPE, TARGET, form.human_nonce.data or "", form.human_answer.data
        )
        if not challenge_ok:
            form.human_answer.errors.append("字符不匹配，请按新图片重新输入。")
    if form_valid and challenge_ok:
        try:
            user = initialize_superadmin(
                form.username.data,
                form.display_name.data,
                form.password.data,
                setup_code=form.setup_code.data or "",
                require_code=code_required,
            )
        except (AdminBootstrapError, ValueError) as error:
            flash(str(error), "error")
        else:
            establish_session(user)
            log_login(user, user.username, True, "setup")
            record_audit("setup.complete", "user", str(user.id), "完成初始化并创建管理员")
            db.session.commit()
            forget_setup_state()
            current_app.extensions["setup_complete"] = True
            flash("管理员已创建，后台可以使用了。", "success")
            return redirect(url_for("admin.dashboard"))
    return _page(form, code_required)


@setup_bp.get("/human-check")
def refresh_human_check():
    if not setup_needed() and not current_user.is_authenticated:
        return jsonify({"ok": False}), 404
    challenge = issue_human_check(SCOPE, TARGET)
    return jsonify({"ok": True, "nonce": challenge.nonce, "image": challenge.image_data})
