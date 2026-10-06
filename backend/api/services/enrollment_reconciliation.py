"""Crash recovery and orphan cleanup for cross-store biometric enrollment."""
import asyncio
import logging
import os

from src.db import (activate_biometric_enrollment, fail_biometric_enrollment,
                    has_current_biometric_identity,
                    list_enrollment_reconciliation_scope, list_incomplete_enrollments,
                    mark_active_enrollment_inconsistent,
                    mark_enrollment_vector_committed)

logger = logging.getLogger(__name__)


async def enrollment_reconciliation_worker(recognizer) -> None:
    interval = max(30, int(os.getenv("ENROLLMENT_RECONCILIATION_SECONDS", "60")))
    while True:
        await asyncio.sleep(interval)
        await asyncio.to_thread(reconcile_biometric_enrollments, recognizer)


def reconcile_biometric_enrollments(recognizer) -> None:
    store = recognizer.vector_store
    for operation in list_incomplete_enrollments(500):
        try:
            exists = store.verify_enrollment(
                operation["organization_id"], operation["person_id"],
                operation["vector_point_id"], operation["idempotency_key"],
            )
            if exists:
                mark_enrollment_vector_committed(operation["id"], operation["organization_id"])
                activate_biometric_enrollment(operation["id"], operation["organization_id"])
            else:
                fail_biometric_enrollment(
                    operation["id"], operation["organization_id"],
                    "Reconciliation found no verified vector",
                )
        except Exception:
            logger.exception("Enrollment reconciliation deferred for operation %s", operation["id"])

    rows = list_enrollment_reconciliation_scope()
    by_org: dict[str, dict[str, str]] = {}
    for row in rows:
        by_org.setdefault(row["organization_id"], {})[row["person_id"]] = row["enrollment_state"]
    for organization_id, database_people in by_org.items():
        try:
            vectors = {item["id"] for item in store.list_identities(organization_id)}
            active = {person_id for person_id, state in database_people.items() if state == "active"}
            known = set(database_people)
            for orphan in vectors - known:
                # The vector listing and database snapshot cannot be atomic
                # across stores. Recheck PostgreSQL after observing the vector:
                # its enrollment row must already exist before Qdrant is written.
                if not has_current_biometric_identity(organization_id, orphan):
                    store.delete_person(organization_id, orphan)
            for missing in active - vectors:
                mark_active_enrollment_inconsistent(organization_id, missing)
        except Exception:
            logger.exception("Enrollment reconciliation deferred for organization %s", organization_id)
