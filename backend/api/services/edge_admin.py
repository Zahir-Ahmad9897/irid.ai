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
                 repo=edge_repo, reassign=None) -> dict:
    """Review a pending Review/Spoof-suspected event.

    `reassign` names a person; when the event belongs to an attendance session
    that is still open (active or in teacher review) and the person is on that
    session's roster, the same transaction records the attendance as
    reviewer-confirmed camera evidence (FR-ATTEND-EDGE-REVIEW-001). Review
    events never carry a person, so `confirm` only confirms the sighting.
    """
    state = REVIEW_STATES.get(action)
    if state is None:
        raise DomainError(422, "Action must be confirm, reject or reassign.")
    if action != "reassign" and person_id:
        raise DomainError(422, "To name the person the camera saw, use reassign.")
    clean_note = (note or "").strip() or None
    if action == "reassign":
        if not person_id:
            raise DomainError(422, "Reassign needs the identity to assign.")
        display_name = repo.get_identity_name(person_id, user["organization_id"])
        if display_name is None:
            raise DomainError(404, "That identity is not enrolled in your organization.")
        row, attendance = (reassign or reassign_with_attendance)(
            user, event_id, person_id=person_id, display_name=display_name, note=clean_note)
        if not row:
            raise DomainError(404, "No pending review with that id in your scope.")
        return {**dict(row), "attendance": attendance}
    row = repo.review_event(event_id, user["organization_id"], department_scope(user), state=state,
                            person_id=None, display_name=None, note=clean_note, actor=user["sub"])
    if not row:
        raise DomainError(404, "No pending review with that id in your scope.")
    audit(user, f"recognition_event.{state}", "recognition_event", event_id, department_id=row["department_id"],
          reason=clean_note)
    return {**dict(row), "attendance": {"marked": False, "reason": "no_person_named"}}


# ---- reviewer-confirmed attendance (FR-ATTEND-EDGE-REVIEW-001) ---------------

ATTENDANCE_OPEN_STATES = ("active", "review")
# FR-ATTEND-LATE-017 (SQA D8): a reviewer-confirmed sighting first seen more than
# this long after the actual start is `late`, like a live match at close. Written
# as a literal in the UPDATE below; must equal LATE_ARRIVAL_GRACE_MINUTES in
# auth-service/src/attendance-session-policy.js (checked by a test).
LATE_ARRIVAL_GRACE_MINUTES = 10
# attendance_records.evidence_status has no dedicated value for this; 'uncertain'
# (otherwise unused) plus a fixed reason marks human-confirmed camera evidence.
REVIEW_EVIDENCE_STATUS = "uncertain"
REVIEW_EVIDENCE_REASON = "Room camera possible match confirmed by a reviewer"

_AUDIT_SQL = """INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type,
                    target_id, before_values, after_values, reason)
                VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s)"""


def _audit_in(conn, user: dict, action: str, target_type: str, target_id: str, *, department_id=None,
              before=None, after=None, reason=None) -> None:
    conn.execute(_AUDIT_SQL, (
        user["organization_id"], department_id, user["sub"], action, target_type, target_id,
        json.dumps(before, default=str) if before is not None else None,
        json.dumps(after, default=str) if after is not None else None, reason,
    ))


def _mark_reviewed_attendance(conn, user: dict, event: dict, person_id: str) -> dict:
    """Runs inside the reassign transaction after the event row is locked."""
    if event["outcome"] == "spoof_suspected":
        return {"marked": False, "reason": "spoof_suspected"}
    if event["outcome"] != "review":
        return {"marked": False, "reason": "not_a_review_event"}
    session_id = event["attendance_session_id"]
    if not session_id:
        return {"marked": False, "reason": "no_attendance_session"}
    # Serialize with end/finalize, which update the session row first.
    session = conn.execute(
        "SELECT state, department_id::text AS department_id FROM class_sessions "
        "WHERE id=%s AND organization_id=%s FOR UPDATE",
        (session_id, user["organization_id"]),
    ).fetchone()
    if not session or session["state"] not in ATTENDANCE_OPEN_STATES:
        return {"marked": False, "reason": "session_closed"}
    captured = event["captured_at"]
    updated = conn.execute(
        """UPDATE attendance_records
              SET evidence_status=%s, reviewed_by_user_id=%s, review_reason=%s,
                  first_seen_at=COALESCE(first_seen_at, %s), last_seen_at=GREATEST(last_seen_at, %s),
                  status=CASE WHEN COALESCE(first_seen_at, %s) > (
                                   SELECT cs.actual_start + interval '10 minutes' FROM class_sessions cs
                                    WHERE cs.id=attendance_records.session_id)
                              THEN 'late' ELSE 'present' END,
                  updated_at=NOW()
            WHERE session_id=%s AND student_id=%s AND status='unresolved'
              AND evidence_status IN ('not_seen', 'uncertain')
        RETURNING student_id::text AS student_id, status""",
        (REVIEW_EVIDENCE_STATUS, user["sub"], REVIEW_EVIDENCE_REASON, captured, captured, captured,
         session_id, person_id),
    ).fetchone()
    if not updated:
        on_roster = conn.execute(
            "SELECT 1 FROM attendance_records WHERE session_id=%s AND student_id=%s",
            (session_id, person_id),
        ).fetchone()
        # Never override the camera's own live match or a teacher's decision.
        return {"marked": False, "reason": "already_recorded" if on_roster else "not_on_roster"}
    _audit_in(conn, user, "attendance_record.camera_review_confirmed", "class_session", session_id,
              department_id=session["department_id"],
              before={"student_id": person_id, "status": "unresolved"},
              after={"student_id": person_id, "status": updated["status"], "evidence_status": REVIEW_EVIDENCE_STATUS,
                     "recognition_event_id": event["event_id"]},
              reason=REVIEW_EVIDENCE_REASON)
    return {"marked": True, "session_id": session_id, "status": updated["status"],
            "evidence_status": REVIEW_EVIDENCE_STATUS}


def reassign_in_transaction(conn, user: dict, event_id: str, *, person_id: str, display_name: str,
                            note: str | None):
    """Lock the pending event, reassign it and (when eligible) mark attendance atomically."""
    scope = department_scope(user)
    event = conn.execute(
        """SELECT e.id::text AS event_id, e.outcome, e.attendance_session_id::text AS attendance_session_id,
                  e.captured_at
             FROM recognition_events e
            WHERE e.id=%(event)s AND e.organization_id=%(org)s AND e.review_state='pending'
              AND (%(depts)s::uuid[] IS NULL OR e.department_id=ANY(%(depts)s::uuid[]))
            FOR UPDATE""",
        {"event": event_id, "org": user["organization_id"], "depts": scope},
    ).fetchone()
    if not event:
        return None, None
    row = conn.execute(
        f"""UPDATE recognition_events e SET review_state='reassigned', reviewed_by_user_id=%(actor)s,
                   reviewed_at=NOW(), review_note=%(note)s, person_id=%(person)s::uuid, display_name=%(name)s
              FROM cameras c
             WHERE e.id=%(event)s AND e.organization_id=%(org)s AND e.review_state='pending' AND c.id=e.camera_id
         RETURNING {edge_repo.EVENT_COLUMNS}""",
        {"actor": user["sub"], "note": note, "person": person_id, "name": display_name,
         "event": event_id, "org": user["organization_id"]},
    ).fetchone()
    if not row:
        return None, None
    _audit_in(conn, user, "recognition_event.reassigned", "recognition_event", event_id,
              department_id=row["department_id"], after={"person_id": person_id}, reason=note)
    return row, _mark_reviewed_attendance(conn, user, event, person_id)


def reassign_with_attendance(user: dict, event_id: str, *, person_id: str, display_name: str, note: str | None):
    with get_db() as conn:  # one transaction: event, attendance and both audit rows
        return reassign_in_transaction(conn, user, event_id, person_id=person_id, display_name=display_name,
                                       note=note)


# ---- teacher read-only view of unaccepted room-camera sightings --------------

MAX_SESSION_SIGHTINGS = 100


def list_session_sightings(user: dict, session_id: str, db=get_db) -> dict:
    """Pending Review/Spoof-suspected sightings for a session the caller teaches.

    Names appear only when a reviewer has named the person; scores, person ids
    and images are never returned.
    """
    if user.get("organization_role") != "teacher":
        raise DomainError(403, "Teacher attendance access required.")
    org = user.get("organization_id")
    with db() as conn:
        session = conn.execute(
            """SELECT cs.state FROM class_sessions cs
                WHERE cs.id=%(session)s AND cs.organization_id=%(org)s
                  AND EXISTS (SELECT 1 FROM teachers t
                               WHERE t.user_id=%(user)s AND t.organization_id=%(org)s
                                 AND (t.id=cs.teacher_id OR t.id IN (
                                      SELECT cot.teacher_id FROM course_offering_teachers cot
                                       WHERE cot.offering_id=cs.offering_id)))""",
            {"session": session_id, "org": org, "user": user.get("sub")},
        ).fetchone()
        if not session:
            raise DomainError(404, "Class session not found.")
        rows = conn.execute(
            """SELECT e.id::text AS event_id, e.outcome, e.display_name, e.captured_at,
                      CASE WHEN e.outcome='review' THEN p.name END AS candidate_name
                 FROM recognition_events e
                 LEFT JOIN people p ON p.id=e.candidate_person_id AND p.organization_id=e.organization_id
                WHERE e.organization_id=%s AND e.attendance_session_id=%s
                  AND e.outcome IN ('review', 'spoof_suspected') AND e.review_state='pending'
                ORDER BY e.captured_at LIMIT %s""",
            (org, session_id, MAX_SESSION_SIGHTINGS),
        ).fetchall()
    sightings = [dict(row) for row in rows]
    return {"session_id": session_id, "session_state": session["state"], "sightings": sightings,
            "possible_matches": sum(1 for s in sightings if s["outcome"] == "review"),
            "spoof_suspected": sum(1 for s in sightings if s["outcome"] == "spoof_suspected")}
