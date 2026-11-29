"""PostgreSQL persistence for operational and audit events."""

import logging
import os
from uuid import uuid4
from contextlib import contextmanager
from contextvars import ContextVar

from psycopg import OperationalError
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

logger = logging.getLogger(__name__)
_tenant_scope = ContextVar('database_tenant_scope', default=None)
_control_scope = ContextVar('database_control_scope', default=False)


@contextmanager
def tenant_database_scope(organization_id):
    tenant = str(organization_id or '').strip()
    if not tenant:
        raise ValueError('Organization scope is required.')
    token = _tenant_scope.set(tenant)
    try:
        yield
    finally:
        _tenant_scope.reset(token)


@contextmanager
def control_database_scope():
    """Internal maintenance only; never authorize this from client input."""
    token = _control_scope.set(True)
    try:
        yield
    finally:
        _control_scope.reset(token)

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required; SQLite is no longer supported")

DB_POOL_MIN = int(os.getenv("DB_POOL_MIN", "1"))
DB_POOL_MAX = int(os.getenv("DB_POOL_MAX", "10"))
DB_POOL_TIMEOUT_SECONDS = float(os.getenv("DB_POOL_TIMEOUT_SECONDS", "5"))
DB_POOL_STARTUP_TIMEOUT_SECONDS = float(os.getenv("DB_POOL_STARTUP_TIMEOUT_SECONDS", "10"))
DB_CONNECT_TIMEOUT_SECONDS = int(os.getenv("DB_CONNECT_TIMEOUT_SECONDS", "5"))
DB_STATEMENT_TIMEOUT_MS = int(os.getenv("DB_STATEMENT_TIMEOUT_MS", "5000"))

if not (0 <= DB_POOL_MIN <= DB_POOL_MAX and DB_POOL_MAX > 0):
    raise RuntimeError("DB pool sizes must satisfy 0 <= DB_POOL_MIN <= DB_POOL_MAX.")
if min(DB_POOL_TIMEOUT_SECONDS, DB_POOL_STARTUP_TIMEOUT_SECONDS, DB_CONNECT_TIMEOUT_SECONDS,
       DB_STATEMENT_TIMEOUT_MS) <= 0:
    raise RuntimeError("Database timeout settings must be positive.")


class DatabaseUnavailableError(RuntimeError):
    """A bounded database acquisition or operation could not complete."""


POOL = ConnectionPool(
    conninfo=DATABASE_URL,
    min_size=DB_POOL_MIN,
    max_size=DB_POOL_MAX,
    timeout=DB_POOL_TIMEOUT_SECONDS,
    kwargs={"row_factory": dict_row, "connect_timeout": DB_CONNECT_TIMEOUT_SECONDS},
    open=False,
)
CONTROL_POOL = ConnectionPool(
    conninfo=os.getenv('CONTROL_DATABASE_URL') or DATABASE_URL,
    min_size=0, max_size=3, timeout=DB_POOL_TIMEOUT_SECONDS,
    kwargs={"row_factory": dict_row, "connect_timeout": DB_CONNECT_TIMEOUT_SECONDS},
    open=False,
)


def init_db() -> None:
    POOL.open(wait=True, timeout=DB_POOL_STARTUP_TIMEOUT_SECONDS)
    CONTROL_POOL.open(wait=True, timeout=DB_POOL_STARTUP_TIMEOUT_SECONDS)
    if os.getenv('ENVIRONMENT', '').lower() == 'production':
        if not os.getenv('CONTROL_DATABASE_URL'):
            raise RuntimeError('Production requires a separate control database credential.')
        with POOL.connection() as conn:
            role = conn.execute("""SELECT rolsuper,rolbypassrls,
                EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace
                  AND pg_has_role(current_user,relowner,'MEMBER')) AS owns_tables,
                EXISTS(SELECT 1 FROM pg_roles r WHERE (r.rolsuper OR r.rolbypassrls)
                  AND pg_has_role(current_user,r.oid,'MEMBER')) AS privileged_membership,
                has_schema_privilege(current_user,'public','CREATE') AS can_create_in_schema,
                EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database()
                  AND pg_has_role(current_user,d.datdba,'MEMBER')) AS owns_database
                FROM pg_roles WHERE rolname=current_user""").fetchone()
            if any(role[key] for key in ('rolsuper', 'rolbypassrls', 'owns_tables',
                                        'privileged_membership', 'can_create_in_schema', 'owns_database')):
                raise RuntimeError('Operational database role must be non-owner, non-superuser and NOBYPASSRLS.')
            incomplete = conn.execute("""SELECT EXISTS(
                SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                JOIN pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
                WHERE n.nspname='public' AND c.relkind IN ('r','p')
                  AND (a.attname IN ('organization_id','organizationId') OR (c.relname='organization' AND a.attname='id'))
                  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
                    OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='iridai_scope_guard'))
                ) OR to_regclass('public.auth_rate_limit_counters') IS NULL AS incomplete""").fetchone()['incomplete']
            if incomplete:
                raise RuntimeError('Tenant isolation migrations are incomplete.')
        with CONTROL_POOL.connection() as conn:
            if not conn.execute('SELECT rolsuper OR rolbypassrls AS allowed FROM pg_roles WHERE rolname=current_user').fetchone()['allowed']:
                raise RuntimeError('Control database role must have explicit RLS bypass for authentication and maintenance.')


def close_db() -> None:
    POOL.close()
    CONTROL_POOL.close()


@contextmanager
def get_db():
    try:
        pool = CONTROL_POOL if _control_scope.get() else POOL
        with pool.connection(timeout=DB_POOL_TIMEOUT_SECONDS) as conn:
            conn.execute(
                "SELECT set_config('statement_timeout', %s, true)",
                (f"{DB_STATEMENT_TIMEOUT_MS}ms",),
            )
            if _tenant_scope.get() and not _control_scope.get():
                conn.execute("SELECT set_config('iridai.tenant_id', %s, true)", (_tenant_scope.get(),))
            yield conn
    except (OperationalError, PoolTimeout) as exc:
        logger.error("database_unavailable error_type=%s", type(exc).__name__)
        raise DatabaseUnavailableError("Database temporarily unavailable.") from exc


@contextmanager
def get_tenant_db(organization_id: str):
    """Open a transaction whose database-visible tenant scope cannot be empty."""
    tenant = str(organization_id or "").strip()
    if not tenant:
        raise ValueError("Organization scope is required.")
    try:
        with POOL.connection(timeout=DB_POOL_TIMEOUT_SECONDS) as conn:
            with conn.transaction():
                conn.execute(
                    "SELECT set_config('statement_timeout', %s, true)",
                    (f"{DB_STATEMENT_TIMEOUT_MS}ms",),
                )
                conn.execute("SELECT set_config('iridai.tenant_id', %s, true)", (tenant,))
                yield conn
    except (OperationalError, PoolTimeout) as exc:
        logger.error("tenant_database_unavailable error_type=%s", type(exc).__name__)
        raise DatabaseUnavailableError("Database temporarily unavailable.") from exc


def database_ready() -> bool:
    try:
        with get_db() as conn:
            return bool(conn.execute("SELECT 1 AS ready").fetchone())
    except DatabaseUnavailableError:
        return False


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
    enrollment_year: int | None = None,
    intake_term: str = "fall",
    course_offering_ids: list[str] | None = None,
    idempotency_key: str | None = None,
    request_fingerprint: str | None = None,
    vector_point_id: str | None = None,
    consent_purpose: str | None = None,
    consent_legal_basis: str | None = None,
    consent_policy_version: str | None = None,
    consent_status: str | None = None,
    consent_evidence_reference: str | None = None,
) -> dict:
    """Atomically create pending directory metadata and its durable operation."""
    if not idempotency_key or not request_fingerprint or not vector_point_id:
        raise ValueError("Enrollment idempotency metadata is required.")
    if consent_status != "granted" or not all((consent_purpose, consent_legal_basis, consent_policy_version)):
        raise ValueError("A granted, versioned biometric processing consent is required.")
    if consent_legal_basis not in {"consent", "legitimate_interest", "legal_obligation", "contract"}:
        raise ValueError("Unsupported biometric processing legal basis.")
    with get_db() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"enroll:{organization_id}:{idempotency_key}",))
        retry = conn.execute(
            "SELECT id::text,person_id::text,identity_record_id::text,state,request_fingerprint,vector_point_id::text "
            "FROM biometric_enrollment_operations WHERE organization_id=%s AND idempotency_key=%s",
            (organization_id, idempotency_key),
        ).fetchone()
        if retry:
            if retry["request_fingerprint"] != request_fingerprint:
                raise ValueError("Idempotency key was already used for a different enrollment request.")
            return {
                "person_id": retry["person_id"], "identity_record_id": retry["identity_record_id"],
                "operation_id": retry["id"], "operation_state": retry["state"],
                "vector_point_id": retry["vector_point_id"], "record_created": False,
            }
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"identity-quota:{organization_id}",))
        quota = conn.execute(
            "SELECT MAX((limits->>'maxIdentities')::integer) AS value FROM organization_entitlements "
            "WHERE organization_id=%s AND status='active' AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW()) "
            "AND limits ? 'maxIdentities'",
            (organization_id,),
        ).fetchone()
        if quota and quota["value"] is not None:
            current = conn.execute(
                "SELECT COUNT(*) AS value FROM biometric_identity_records WHERE organization_id=%s AND archived_at IS NULL "
                "AND enrollment_state IN ('pending','vector_committed','active')",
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
                    "UPDATE people SET name=%s,enrolled_by_user_id=%s,batch_number=%s,enrollment_year=%s,intake_term=%s,updated_at=NOW() WHERE id=%s",
                    (display_name, enrolled_by_user_id, batch_number, enrollment_year, intake_term, person_id),
                )
            else:
                person_id = str(uuid4())
                conn.execute(
                    """INSERT INTO people
                       (id,organization_id,department_id,person_type,registration_number,name,enrollment_status,enrolled_by_user_id,semester_id,batch_number,enrollment_year,intake_term)
                       VALUES (%s,%s,%s,%s,%s,%s,'not_enrolled',%s,NULL,%s,%s,%s)""",
                    (person_id, organization_id, department_id, person_type, registration_number, display_name, enrolled_by_user_id, batch_number, enrollment_year, intake_term),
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
            "SELECT id,enrollment_state FROM biometric_identity_records WHERE organization_id=%s AND person_id=%s AND archived_at IS NULL FOR UPDATE",
            (organization_id, person_id),
        ).fetchone() if person_id else None
        record = conn.execute(
            """INSERT INTO biometric_identity_records
               (id, organization_id, department_id, gallery_name, display_name, enrolled_by_user_id, person_id, enrollment_state)
               VALUES (%s, %s, %s, %s, %s, %s, %s, 'pending')
               ON CONFLICT (organization_id, department_id, gallery_name)
               DO UPDATE SET display_name = EXCLUDED.display_name,
                             enrolled_by_user_id = EXCLUDED.enrolled_by_user_id,
                             person_id = EXCLUDED.person_id, enrolled_at = NOW(), archived_at = NULL,
                             enrollment_state = CASE WHEN biometric_identity_records.enrollment_state='active'
                                                     THEN 'active' ELSE 'pending' END
               RETURNING id::text,enrollment_state""",
            (str(uuid4()), organization_id, department_id, stable_gallery_name, display_name, enrolled_by_user_id, person_id),
        ).fetchone()
        identity_record_id = str(existing_biometric["id"] if existing_biometric else record["id"])
        conn.execute(
            "INSERT INTO biometric_consents (id,organization_id,person_id,purpose,legal_basis,policy_version,consent_status,recorded_by_user_id,evidence_reference) "
            "VALUES (%s,%s,%s,%s,%s,%s,'granted',%s,%s) "
            "ON CONFLICT (organization_id,person_id,purpose,policy_version) DO UPDATE SET consent_status='granted',withdrawn_at=NULL,recorded_at=NOW(),recorded_by_user_id=EXCLUDED.recorded_by_user_id,evidence_reference=EXCLUDED.evidence_reference",
            (str(uuid4()), organization_id, person_id, consent_purpose, consent_legal_basis, consent_policy_version, enrolled_by_user_id, consent_evidence_reference),
        )
        operation_id = str(uuid4())
        conn.execute(
            "INSERT INTO biometric_enrollment_operations "
            "(id,organization_id,identity_record_id,person_id,idempotency_key,request_fingerprint,vector_point_id,state,requested_by_user_id) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,'pending',%s)",
            (operation_id, organization_id, identity_record_id, person_id, idempotency_key,
             request_fingerprint, vector_point_id, enrolled_by_user_id),
        )
        return {
            "person_id": str(person_id), "identity_record_id": identity_record_id,
            "operation_id": operation_id, "operation_state": "pending",
            "vector_point_id": vector_point_id, "record_created": existing_biometric is None,
        }


def mark_enrollment_vector_committed(operation_id: str, organization_id: str) -> None:
    with get_db() as conn:
        row = conn.execute(
            "UPDATE biometric_enrollment_operations SET state='vector_committed',last_error=NULL,updated_at=NOW() "
            "WHERE id=%s AND organization_id=%s AND state IN ('pending','failed','vector_committed') RETURNING identity_record_id",
            (operation_id, organization_id),
        ).fetchone()
        if not row:
            raise ValueError("Enrollment operation is unavailable or belongs to another organization.")
        conn.execute(
            "UPDATE biometric_identity_records SET enrollment_state='vector_committed' "
            "WHERE id=%s AND organization_id=%s AND enrollment_state<>'active'",
            (row["identity_record_id"], organization_id),
        )

def activate_biometric_enrollment(operation_id: str, organization_id: str) -> None:
    """Atomically expose verified metadata and complete the durable operation."""
    with get_db() as conn:
        operation = conn.execute(
            "SELECT o.identity_record_id,o.person_id,o.state,o.requested_by_user_id,"
            "b.display_name,b.department_id FROM biometric_enrollment_operations o "
            "JOIN biometric_identity_records b ON b.id=o.identity_record_id "
            "WHERE o.id=%s AND o.organization_id=%s FOR UPDATE",
            (operation_id, organization_id),
        ).fetchone()
        if not operation or operation["state"] not in {"vector_committed", "active"}:
            raise ValueError("Enrollment vector has not been verified.")
        already_active = operation["state"] == "active"
        conn.execute(
            "UPDATE biometric_identity_records SET enrollment_state='active',archived_at=NULL "
            "WHERE id=%s AND organization_id=%s",
            (operation["identity_record_id"], organization_id),
        )
        conn.execute(
            "UPDATE people SET enrollment_status='enrolled',updated_at=NOW() WHERE id=%s AND organization_id=%s",
            (operation["person_id"], organization_id),
        )
        conn.execute(
            "UPDATE biometric_enrollment_operations SET state='active',last_error=NULL,updated_at=NOW() "
            "WHERE id=%s AND organization_id=%s",
            (operation_id, organization_id),
        )
        if not already_active:
            conn.execute(
                "INSERT INTO system_logs (camera,name,status,confidence,organization_id,department_id) "
                "VALUES ('System Enrollment',%s,'known',1.0,%s,%s)",
                (operation["display_name"], organization_id, operation["department_id"]),
            )
            conn.execute(
                "INSERT INTO tenant_audit_events (organization_id,actor_user_id,action,target_type,target_id) "
                "VALUES (%s,%s,'ENROLL_IDENTITY','biometric_identity',%s)",
                (organization_id, operation["requested_by_user_id"], str(operation["person_id"])),
            )


def fail_biometric_enrollment(operation_id: str, organization_id: str, reason: str) -> None:
    with get_db() as conn:
        operation = conn.execute(
            "UPDATE biometric_enrollment_operations SET state='failed',last_error=%s,updated_at=NOW() "
            "WHERE id=%s AND organization_id=%s AND state<>'active' RETURNING identity_record_id,person_id",
            (reason[:200], operation_id, organization_id),
        ).fetchone()
        if not operation:
            return
        conn.execute(
            "UPDATE biometric_identity_records SET enrollment_state='failed' "
            "WHERE id=%s AND organization_id=%s AND enrollment_state<>'active'",
            (operation["identity_record_id"], organization_id),
        )


def is_active_biometric_identity(organization_id: str, person_id: str) -> bool:
    with get_db() as conn:
        return bool(conn.execute(
            "SELECT 1 FROM biometric_identity_records b WHERE b.organization_id=%s AND b.person_id=%s "
            "AND b.enrollment_state='active' AND b.archived_at IS NULL "
            "AND EXISTS (SELECT 1 FROM biometric_consents c WHERE c.organization_id=b.organization_id AND c.person_id=b.person_id AND c.consent_status='granted' AND c.withdrawn_at IS NULL)",
            (organization_id, person_id),
        ).fetchone())

def withdraw_biometric_consent(organization_id: str, person_id: str, purpose: str, actor_user_id: str) -> None:
    """Withdraw consent and make the identity ineligible for recognition."""
    with get_db() as conn:
        row = conn.execute(
            "UPDATE biometric_consents SET consent_status='withdrawn', withdrawn_at=NOW() "
            "WHERE organization_id=%s AND person_id=%s AND purpose=%s AND consent_status='granted' RETURNING id",
            (organization_id, person_id, purpose),
        ).fetchone()
        if row:
            conn.execute(
                "INSERT INTO tenant_audit_events (organization_id,actor_user_id,action,target_type,target_id) VALUES (%s,%s,'WITHDRAW_BIOMETRIC_CONSENT','person',%s)",
                (organization_id, actor_user_id, person_id),
            )


def list_incomplete_enrollments(limit: int = 100) -> list[dict]:
    with get_db() as conn:
        return conn.execute(
            "SELECT o.id::text,o.organization_id,o.person_id::text,o.identity_record_id::text,"
            "o.idempotency_key,o.vector_point_id::text,o.state "
            "FROM biometric_enrollment_operations o WHERE o.state<>'active' "
            "ORDER BY o.updated_at LIMIT %s",
            (limit,),
        ).fetchall()


def list_enrollment_reconciliation_scope() -> list[dict]:
    with get_db() as conn:
        return conn.execute(
            "SELECT organization_id,person_id::text,enrollment_state FROM biometric_identity_records "
            "WHERE archived_at IS NULL",
        ).fetchall()


def has_current_biometric_identity(organization_id: str, person_id: str) -> bool:
    """Recheck ownership immediately before orphan-vector compensation.

    Enrollment writes PostgreSQL before Qdrant. A fresh database check therefore
    prevents the reconciliation worker from deleting a vector that appeared
    after its initial database snapshot but belongs to a newly committed pending
    operation.
    """
    with get_db() as conn:
        return bool(conn.execute(
            "SELECT 1 FROM biometric_identity_records "
            "WHERE organization_id=%s AND person_id=%s AND archived_at IS NULL",
            (organization_id, person_id),
        ).fetchone())


def mark_active_enrollment_inconsistent(organization_id: str, person_id: str) -> None:
    with get_db() as conn:
        conn.execute(
            "UPDATE biometric_identity_records SET enrollment_state='failed' "
            "WHERE organization_id=%s AND person_id=%s AND enrollment_state='active' AND archived_at IS NULL",
            (organization_id, person_id),
        )
        conn.execute(
            "UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() "
            "WHERE organization_id=%s AND id=%s",
            (organization_id, person_id),
        )
        conn.execute(
            "UPDATE biometric_enrollment_operations SET state='failed',last_error='Active record has no vector',updated_at=NOW() "
            "WHERE organization_id=%s AND person_id=%s AND state='active'",
            (organization_id, person_id),
        )
