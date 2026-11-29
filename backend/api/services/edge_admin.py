"""Edge administration: device registration, camera policy, events, review (SRS 6.2)."""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import uuid

from api.core.errors import DomainError
from api.repositories import edge as edge_repo
from src.db import get_db
from src.edge.decision import DecisionPolicy

DEVICE_SECRET_BYTES = 32
REVIEW_STATES = {"confirm": "confirmed", "reject": "rejected", "reassign": "reassigned"}


def hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def secret_matches(secret: str, expected_hash: str) -> bool:
    return hmac.compare_digest(hash_secret(secret), expected_hash or "")


def department_scope(user: dict) -> list[str] | None:
    """Owners and org admins see the whole organization; department admins their departments."""
    roles = set((user.get("organization_role") or "").split(","))
    if roles & {"owner", "org_admin"}:
        return None
    return list(user.get("department_ids") or [])


def audit(user: dict, action: str, target_type: str, target_id: str, *, department_id=None,
          before=None, after=None, reason=None) -> None:
    with get_db() as conn:
        conn.execute(
            """INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type,
                   target_id, before_values, after_values, reason)
               VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s)""",
            (user["organization_id"], department_id, user["sub"], action, target_type, target_id,
             json.dumps(before, default=str) if before is not None else None,
             json.dumps(after, default=str) if after is not None else None, reason),
        )


def _camera_in_scope(user: dict, camera_id: str, repo=edge_repo) -> dict:
    camera = repo.get_camera(camera_id, user["organization_id"])
    scope = department_scope(user)
    if not camera or (scope is not None and camera["department_id"] not in scope):
        raise DomainError(404, "Camera was not found in your scope.")
    return camera


def register_device(user: dict, camera_id: str, name: str, repo=edge_repo) -> dict:
    camera = _camera_in_scope(user, camera_id, repo)
    if not camera["enabled"]:
        raise DomainError(409, "Enable the camera before registering an edge device.")
    device_id = str(uuid.uuid4())
    secret = secrets.token_urlsafe(DEVICE_SECRET_BYTES)
    if not repo.create_device(device_id=device_id, organization_id=user["organization_id"], camera_id=camera_id,
                              name=name.strip(), secret_hash=hash_secret(secret), actor=user["sub"]):
        raise DomainError(409, "This camera already has an active device. Revoke it first.")
    audit(user, "edge_device.registered", "edge_device", device_id, department_id=camera["department_id"],
          after={"camera_id": camera_id, "name": name.strip()})
    # The secret is shown once; only its hash is stored.
    return {"device_id": device_id, "camera_id": camera_id, "name": name.strip(),
            "device_secret": secret, "authorization": f"Device {device_id}.{secret}"}


def revoke_device(user: dict, device_id: str, repo=edge_repo) -> dict:
    row = repo.revoke_device(device_id, user["organization_id"], department_scope(user))
    if not row:
        raise DomainError(404, "Active device was not found in your scope.")
    audit(user, "edge_device.revoked", "edge_device", device_id, after={"camera_id": row["camera_id"]})
    return {"status": "revoked", "device_id": device_id}


def update_policy(user: dict, camera_id: str, policy: dict, repo=edge_repo) -> dict:
    camera = _camera_in_scope(user, camera_id, repo)
    try:
        DecisionPolicy(policy["t_high"], policy["t_low"], policy["margin"])
        if policy.get("night_t_high") is not None:
            DecisionPolicy(policy["night_t_high"], policy["night_t_low"], policy["night_margin"])
    except (TypeError, ValueError) as exc:
        raise DomainError(422, str(exc)) from exc
    before = repo.get_camera_policy(camera_id, user["organization_id"])
    repo.upsert_policy(camera_id, user["organization_id"], policy, user["sub"])
    audit(user, "edge_policy.updated", "camera", camera_id, department_id=camera["department_id"],
          before=dict(before) if before else None, after=policy)
    return {"status": "updated", "camera_id": camera_id, **policy}


def review_event(user: dict, event_id: str, action: str, person_id: str | None, note: str | None,
                 repo=edge_repo) -> dict:
    state = REVIEW_STATES.get(action)
    if state is None:
        raise DomainError(422, "Action must be confirm, reject or reassign.")
    display_name = None
    if action == "reassign":
        if not person_id:
            raise DomainError(422, "Reassign needs the identity to assign.")
        display_name = repo.get_identity_name(person_id, user["organization_id"])
        if display_name is None:
            raise DomainError(404, "That identity is not enrolled in your organization.")
    row = repo.review_event(event_id, user["organization_id"], department_scope(user), state=state,
                            person_id=person_id, display_name=display_name, note=(note or "").strip() or None,
                            actor=user["sub"])
    if not row:
        raise DomainError(404, "No pending review with that id in your scope.")
    audit(user, f"recognition_event.{state}", "recognition_event", event_id, department_id=row["department_id"],
          after={"person_id": person_id} if person_id else None, reason=(note or None))
    return dict(row)
