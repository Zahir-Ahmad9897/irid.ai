"""PostgreSQL persistence for operational and audit events."""

import os
from uuid import uuid4
from contextlib import contextmanager

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required; SQLite is no longer supported")

POOL = ConnectionPool(
    conninfo=DATABASE_URL,
    min_size=int(os.getenv("DB_POOL_MIN", "1")),
    max_size=int(os.getenv("DB_POOL_MAX", "10")),
    kwargs={"row_factory": dict_row},
    open=False,
)


def init_db() -> None:
    POOL.open(wait=True)


def close_db() -> None:
    POOL.close()


@contextmanager
def get_db():
    with POOL.connection() as conn:
        yield conn


def insert_log(
    camera: str,
    name: str | None,
    status: str,
    confidence: float | None,
    liveness_status: str | None = None,
    liveness_score: float | None = None,
    liveness_model: str | None = None,
    liveness_frames: int | None = None,
    organization_id: str | None = None,
    department_id: str | None = None,
) -> None:
    with get_db() as conn:
        conn.execute(
            """INSERT INTO system_logs
               (camera, name, status, confidence, liveness_status, liveness_score,
                liveness_model, liveness_frames, organization_id, department_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (camera, name, status, confidence, liveness_status, liveness_score,
             liveness_model, liveness_frames, organization_id, department_id),
        )


def insert_audit(action: str, target: str | None, actor: str, organization_id: str) -> None:
    with get_db() as conn:
        conn.execute(
            "INSERT INTO tenant_audit_events (organization_id,actor_user_id,action,target_type,target_id) "
            "VALUES (%s,%s,%s,'biometric_identity',%s)",
            (organization_id, actor, action, target or "unknown"),
        )


def insert_biometric_identity(
    organization_id: str,
    department_id: str | None,
    gallery_name: str,
    display_name: str,
    enrolled_by_user_id: str,
    registration_number: str | None = None,
    person_type: str = "student",
    semester_id: str | None = None,
    batch_number: str | None = None,
    course_offering_ids: list[str] | None = None,
) -> dict:
    """Persist tenant-safe directory metadata; never stores an embedding or image."""
    with get_db() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"identity-quota:{organization_id}",))
        quota = conn.execute(
            "SELECT MAX((limits->>'maxIdentities')::integer) AS value FROM organization_entitlements "
            "WHERE organization_id=%s AND status='active' AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW()) "
            "AND limits ? 'maxIdentities'",
            (organization_id,),
        ).fetchone()
        if quota and quota["value"] is not None:
            current = conn.execute(
                "SELECT COUNT(*) AS value FROM biometric_identity_records WHERE organization_id=%s AND archived_at IS NULL",
                (organization_id,),
            ).fetchone()["value"]
            if current >= quota["value"]:
                raise ValueError("The active subscription identity limit has been reached.")
        person_id = None
        if department_id and (registration_number or person_type == "faculty"):
            existing = conn.execute(
                "SELECT id, department_id, person_type FROM people WHERE organization_id=%s AND registration_number=%s AND archived_at IS NULL FOR UPDATE",
                (organization_id, registration_number),
            ).fetchone() if registration_number else None
            if existing and str(existing["department_id"]) != str(department_id):
                raise ValueError("Registration number already belongs to another department.")
            if existing and existing["person_type"] != person_type:
                raise ValueError("Registration number already belongs to a different person type.")
            if existing:
                person_id = existing["id"]
                conn.execute(
                    "UPDATE people SET name=%s,enrollment_status='enrolled',enrolled_by_user_id=%s,semester_id=%s,batch_number=%s,updated_at=NOW() WHERE id=%s",
                    (display_name, enrolled_by_user_id, semester_id, batch_number, person_id),
                )
            else:
                person_id = str(uuid4())
                conn.execute(
                    """INSERT INTO people
                       (id,organization_id,department_id,person_type,registration_number,name,enrollment_status,enrolled_by_user_id,semester_id,batch_number)
                       VALUES (%s,%s,%s,%s,%s,%s,'enrolled',%s,%s,%s)""",
                    (person_id, organization_id, department_id, person_type, registration_number, display_name, enrolled_by_user_id, semester_id, batch_number),
                )
            for offering_id in course_offering_ids or []:
                conn.execute(
                    """INSERT INTO course_enrollments (offering_id,student_id)
                       SELECT id,%s FROM course_offerings WHERE id=%s AND organization_id=%s
                         AND department_id=%s AND semester_id=%s AND archived_at IS NULL
                       ON CONFLICT (offering_id,student_id) DO UPDATE SET dropped_at=NULL""",
                    (person_id, offering_id, organization_id, department_id, semester_id),
                )
        stable_gallery_name = str(person_id or gallery_name)
        existing_biometric = conn.execute(
            "SELECT id FROM biometric_identity_records WHERE organization_id=%s AND person_id=%s AND archived_at IS NULL FOR UPDATE",
            (organization_id, person_id),
        ).fetchone() if person_id else None
        conn.execute(
            """INSERT INTO biometric_identity_records
               (id, organization_id, department_id, gallery_name, display_name, enrolled_by_user_id, person_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (organization_id, department_id, gallery_name)
               DO UPDATE SET display_name = EXCLUDED.display_name,
                             enrolled_by_user_id = EXCLUDED.enrolled_by_user_id,
                             person_id = EXCLUDED.person_id, enrolled_at = NOW(), archived_at = NULL""",
            (str(uuid4()), organization_id, department_id, stable_gallery_name, display_name, enrolled_by_user_id, person_id),
        )
        return {"person_id": str(person_id) if person_id else None, "record_created": existing_biometric is None}


def compensate_failed_vector_enrollment(organization_id: str, person_id: str, record_created: bool) -> None:
    """Remove only metadata created by a vector write that failed."""
    if not record_created:
        return
    with get_db() as conn:
        conn.execute(
            "UPDATE biometric_identity_records SET archived_at=NOW() WHERE organization_id=%s AND person_id=%s AND archived_at IS NULL",
            (organization_id, person_id),
        )
        conn.execute(
            "UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE organization_id=%s AND id=%s",
            (organization_id, person_id),
        )
