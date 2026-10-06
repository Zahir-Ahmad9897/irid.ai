"""SQL for cross-store (Postgres + vector DB) biometric deletion operations."""
import json

from src.db import get_db


def create_delete_operation(operation_id, organization_id, identity_record_id, person_id, requested_by, reason) -> str:
    """Create the delete operation, or reset a previous failed/completed one for the same record."""
    with get_db() as conn:
        row = conn.execute(
            "INSERT INTO biometric_operations(id,organization_id,identity_record_id,person_id,operation,state,requested_by,reason) "
            "VALUES(%s,%s,%s,%s,'delete','requested',%s,%s) "
            "ON CONFLICT (identity_record_id, operation) DO UPDATE SET "
            "state='requested', requested_by=EXCLUDED.requested_by, reason=EXCLUDED.reason, "
            "last_error=NULL, updated_at=NOW() "
            "RETURNING id",
            (operation_id, organization_id, identity_record_id, person_id, requested_by, reason),
        ).fetchone()
    return str(row["id"])


def mark_failed(operation_id, error: str):
    with get_db() as conn:
        conn.execute(
            "UPDATE biometric_operations SET state='failed',last_error=%s,updated_at=NOW() WHERE id=%s",
            (error, operation_id),
        )


def set_vector_deleted(operation_id):
    with get_db() as conn:
        conn.execute(
            "UPDATE biometric_operations SET state='vector_deleted',updated_at=NOW(),last_error=NULL WHERE id=%s",
            (operation_id,),
        )


def complete_deletion(operation_id, record, user, reason):
    """Single transaction: archive record, reset person, audit, mark completed."""
    with get_db() as conn:
        conn.execute("UPDATE biometric_operations SET state='vector_deleted',updated_at=NOW() WHERE id=%s", (operation_id,))
        conn.execute(
            "UPDATE biometric_identity_records SET archived_at=NOW() WHERE id=%s AND organization_id=%s",
            (record["id"], user["organization_id"]),
        )
        conn.execute(
            "UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE id=%s",
            (record["person_id"],),
        )
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) "
            "VALUES(%s,%s,%s,'DELETE_IDENTITY','biometric_identity',%s,%s::jsonb,%s)",
            (user["organization_id"], record.get("department_id"), user["sub"], str(record["id"]),
             json.dumps({"name": record["display_name"], "operationId": operation_id}), reason),
        )
        conn.execute("UPDATE biometric_operations SET state='completed',updated_at=NOW() WHERE id=%s", (operation_id,))


def list_incomplete(limit: int = 100):
    with get_db() as conn:
        return conn.execute(
            "SELECT * FROM biometric_operations WHERE state IN ('requested','vector_deleted') "
            "ORDER BY created_at LIMIT %s",
            (limit,),
        ).fetchall()


def complete_recovered(operation):
    with get_db() as conn:
        record = conn.execute(
            "SELECT department_id,display_name FROM biometric_identity_records "
            "WHERE id=%s AND organization_id=%s FOR UPDATE",
            (operation["identity_record_id"], operation["organization_id"]),
        ).fetchone()
        conn.execute(
            "UPDATE biometric_identity_records SET archived_at=COALESCE(archived_at,NOW()) WHERE id=%s AND organization_id=%s",
            (operation["identity_record_id"], operation["organization_id"]),
        )
        conn.execute(
            "UPDATE people SET enrollment_status='not_enrolled',updated_at=NOW() WHERE id=%s",
            (operation["person_id"],),
        )
        conn.execute(
            "INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) "
            "VALUES(%s,%s,%s,'DELETE_IDENTITY','biometric_identity',%s,%s::jsonb,%s)",
            (
                operation["organization_id"],
                record["department_id"] if record else None,
                operation["requested_by"],
                str(operation["identity_record_id"]),
                json.dumps({
                    "name": record["display_name"] if record else None,
                    "operationId": str(operation["id"]),
                    "recovered": True,
                }),
                operation["reason"],
            ),
        )
        conn.execute(
            "UPDATE biometric_operations SET state='completed',updated_at=NOW(),last_error=NULL WHERE id=%s",
            (operation["id"],),
        )
