"""SQL for biometric identity records, deletion requests and org-wide cleanup."""
import json
from uuid import uuid4

from src.db import get_db, get_tenant_db


class DuplicateDeletionRequest(Exception):
    pass


def list_active_identities(organization_id):
    with get_db() as conn:
        return conn.execute(
            """SELECT b.id::text,b.person_id::text AS person_id,b.display_name AS name,p.registration_number AS registration_number,
                      p.person_type,d.name AS department,b.enrolled_at
                 FROM biometric_identity_records b
                LEFT JOIN people p ON p.id=b.person_id LEFT JOIN departments d ON d.id=b.department_id
                WHERE b.organization_id=%s AND b.archived_at IS NULL AND b.enrollment_state='active'
                ORDER BY b.enrolled_at DESC""",
            (organization_id,),
        ).fetchall()


def list_deletion_events(organization_id):
    if not organization_id:
        raise ValueError("Organization scope is required.")
    with get_tenant_db(organization_id) as conn:
        return conn.execute(
            """SELECT id,occurred_at AS timestamp,action,target_id,reason,
                      COALESCE(after_values->>'name',target_id) AS target
                 FROM tenant_audit_events_scoped WHERE organization_id=%s AND action='DELETE_IDENTITY'
                ORDER BY occurred_at DESC LIMIT 200""",
            (organization_id,),
        ).fetchall()


def list_deletion_requests(organization_id):
    with get_db() as conn:
        return conn.execute(
            """SELECT r.id::text,r.identity_record_id::text AS identity_id,b.display_name AS name,
                      r.reason,r.status,r.requested_at,r.review_reason
                 FROM identity_deletion_requests r JOIN biometric_identity_records b ON b.id=r.identity_record_id
                WHERE r.organization_id=%s ORDER BY r.requested_at DESC LIMIT 200""",
            (organization_id,),
        ).fetchall()


def get_active_record(identity_id, organization_id):
    # NOTE: FOR UPDATE releases when this connection closes, so it does not protect the
    # later deletion. Kept for behaviour parity; see README "known bugs".
    with get_db() as conn:
        return conn.execute(
            """SELECT id,person_id,gallery_name,display_name,department_id FROM biometric_identity_records
                WHERE id=%s AND organization_id=%s AND archived_at IS NULL AND enrollment_state='active' FOR UPDATE""",
            (identity_id, organization_id),
        ).fetchone()


def get_active_record_by_name(organization_id, name):
    with get_db() as conn:
        return conn.execute(
            """SELECT id,person_id,display_name,department_id FROM biometric_identity_records
                 WHERE organization_id=%s AND display_name=%s AND archived_at IS NULL AND enrollment_state='active'""",
            (organization_id, name),
        ).fetchone()


def get_active_record_in_departments(identity_id, organization_id, department_ids):
    with get_db() as conn:
        return conn.execute(
            """SELECT b.id,b.person_id,b.department_id,b.display_name,b.gallery_name,b.enrollment_state FROM biometric_identity_records b
                WHERE (b.id::text=%s OR b.person_id::text=%s)
                  AND b.organization_id::text=%s
                  AND b.department_id::text = ANY(%s::text[])
                  AND b.archived_at IS NULL AND b.enrollment_state='active'""",
            (identity_id, identity_id, organization_id, department_ids or []),
        ).fetchone()


def get_active_person_for_sample(person_id, organization_id, department_ids=None):
    params = [person_id, organization_id]
    department_clause = ""
    if department_ids is not None:
        department_clause = " AND b.department_id::text = ANY(%s::text[])"
        params.append(department_ids or [])
    with get_db() as conn:
        return conn.execute(
            """SELECT b.id,b.person_id::text AS person_id,b.department_id::text AS department_id,
                      b.display_name,p.person_type
                 FROM biometric_identity_records b
                 JOIN people p ON p.id=b.person_id
                WHERE b.person_id::text=%s AND b.organization_id=%s
                  AND b.archived_at IS NULL AND b.enrollment_state='active'"""
            + department_clause,
            tuple(params),
        ).fetchone()


def record_sample_added(organization_id, department_id, person_id, actor_id, samples_count):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO tenant_audit_events "
            "(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) "
            "VALUES(%s,%s,%s,'ADD_BIOMETRIC_SAMPLE','biometric_identity',%s,%s::jsonb)",
            (organization_id, department_id, actor_id, person_id,
             json.dumps({"samplesCount": samples_count})),
        )


def insert_deletion_request(organization_id, record, requested_by, reason) -> str:
    request_id = str(uuid4())
    try:
        with get_db() as conn:
            conn.execute(
                "INSERT INTO identity_deletion_requests(id,organization_id,department_id,identity_record_id,person_id,requested_by_user_id,reason) "
                "VALUES(%s,%s,%s,%s,%s,%s,%s)",
                (request_id, organization_id, record["department_id"], record["id"], record["person_id"], requested_by, reason),
            )
    except Exception as exc:  # TODO: narrow to your driver's UniqueViolation
        raise DuplicateDeletionRequest from exc
    return request_id


def get_pending_request(request_id, organization_id):
    with get_db() as conn:
        return conn.execute(
            "SELECT r.*,b.gallery_name,b.display_name FROM identity_deletion_requests r "
            "JOIN biometric_identity_records b ON b.id=r.identity_record_id "
            "WHERE r.id=%s AND r.organization_id=%s AND r.status='pending' FOR UPDATE",
            (request_id, organization_id),
        ).fetchone()


def set_request_review(request_id, decision, reviewer_id, review_reason):
    with get_db() as conn:
        conn.execute(
            "UPDATE identity_deletion_requests SET status=%s,reviewed_by_user_id=%s,review_reason=%s,reviewed_at=NOW() WHERE id=%s",
            (decision, reviewer_id, review_reason, request_id),
        )


def archive_legacy_record(record, user, reason, removed_samples):
    with get_db() as conn:
        conn.execute(
            "UPDATE biometric_identity_records SET archived_at=NOW() WHERE id=%s AND organization_id=%s",
            (record["id"], user["organization_id"]),
        )
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) "
            "VALUES(%s,%s,%s,'DELETE_LEGACY_IDENTITY','biometric_identity',%s,%s::jsonb,%s)",
            (user["organization_id"], record.get("department_id"), user["sub"], str(record["id"]),
             json.dumps({"name": record["display_name"], "removedSamples": removed_samples}), reason),
        )


def archive_all_for_organization(organization_id, actor_id, removed_samples, reason) -> int:
    with get_db() as conn:
        records = conn.execute(
            "UPDATE biometric_identity_records SET archived_at=NOW() WHERE organization_id=%s AND archived_at IS NULL RETURNING person_id",
            (organization_id,),
        ).fetchall()
        person_ids = [row["person_id"] for row in records if row["person_id"]]
        if person_ids:
            conn.execute(
                "UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE organization_id=%s AND id=ANY(%s)",
                (organization_id, person_ids),
            )
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id,after_values,reason) "
            "VALUES(%s,%s,'DELETE_ALL_BIOMETRIC_ENROLLMENTS','organization',%s,%s::jsonb,%s)",
            (organization_id, actor_id, organization_id,
             json.dumps({"records": len(records), "removedSamples": removed_samples}), reason),
        )
    return len(records)
