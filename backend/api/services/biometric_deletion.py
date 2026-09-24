"""Cross-store (Postgres + vector DB) biometric deletion and crash recovery."""
import logging
from uuid import uuid4
from src.vector_store import VectorStoreError
from api.core.errors import DomainError
from api.repositories import biometric_operations as ops
from api.repositories import identities as identity_repo

logger = logging.getLogger(__name__)


def recover_biometric_deletions(recognizer) -> None:
    """Complete idempotent cross-store deletions left by an interrupted request."""
    for operation in ops.list_incomplete(100):
        try:
            if operation["state"] == "requested":
                # Qdrant deletion is idempotent: zero points also means the desired
                # postcondition was already reached before an interrupted state update.
                recognizer.vector_store.delete_person(operation["organization_id"], str(operation["person_id"]))
                ops.set_vector_deleted(operation["id"])
            ops.complete_recovered(operation)
        except Exception:
            logger.exception("Biometric deletion recovery failed for operation %s", operation["id"])
            ops.mark_failed(operation["id"], "Recovery failed; operator review required")


def delete_biometric_record(recognizer, record: dict, user: dict, reason: str) -> dict:
    operation_id = ops.create_delete_operation(
        str(uuid4()), user["organization_id"], record["id"], record["person_id"], user["sub"], reason
    )
    try:
        # Idempotent: 0 removed means the vectors are already gone (the desired end state).
        removed = recognizer.vector_store.delete_person(user["organization_id"], str(record["person_id"]))
    except VectorStoreError:
        ops.mark_failed(operation_id, "Vector deletion failed")
        raise DomainError(409, "Biometric gallery deletion failed; directory record was preserved.") from None
    ops.complete_deletion(operation_id, record, user, reason)
    name = record["display_name"]
    return {"status": "success", "message": f"Deleted identity '{name}'.",
            "deleted_name": name, "removed_samples": removed}


def delete_legacy_biometric_record(recognizer, record: dict, user: dict, reason: str) -> dict:
    """Remove a pre-person-directory identity without dropping tenant isolation."""
    store = recognizer.vector_store
    reference = str(record.get("gallery_name") or record["display_name"])
    removed = store.delete_identity_reference(user["organization_id"], reference)
    if not removed and reference != record["display_name"]:
        removed = store.delete_identity_reference(user["organization_id"], record["display_name"])
    identity_repo.archive_legacy_record(record, user, reason, removed)
    return {"status": "success", "removed_samples": removed}


def delete_any(recognizer, record: dict, user: dict, reason: str) -> dict:
    """Pick modern vs legacy deletion depending on whether the record has a person_id."""
    if record["person_id"]:
        return delete_biometric_record(recognizer, record, user, reason)
    return delete_legacy_biometric_record(recognizer, record, user, reason)
