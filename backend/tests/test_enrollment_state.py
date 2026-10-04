import unittest
import os
from unittest.mock import MagicMock, patch

import numpy as np

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from api.core.errors import DomainError
from api.services.enrollment import EnrollmentCommand, append_person_sample, enroll_person
from api.services.enrollment_reconciliation import reconcile_biometric_enrollments


USER = {
    "organization_id": "org-a", "sub": "admin-a", "organization_role": "owner",
    "department_ids": [],
}
COMMAND = EnrollmentCommand(
    name="Alice", registration_number="REG-1", department_id="department-a",
    idempotency_key="request-fixed-1",
    consent_purpose="attendance", consent_legal_basis="consent", consent_policy_version="privacy-2026-01",
)
METADATA = {
    "person_id": "person-a", "identity_record_id": "record-a", "operation_id": "operation-a",
    "operation_state": "pending", "vector_point_id": "8ec57b20-31e2-5db0-b91c-47908a47da1a",
    "record_created": True,
}


class EnrollmentStateTests(unittest.TestCase):
    def recognizer(self):
        recognizer = MagicMock()
        recognizer.prepare_enrollment.return_value = {"status": "success", "embedding": np.ones(512)}
        recognizer.commit_enrollment.return_value = {
            "status": "success", "message": "enrolled", "enrolled_name": "Alice", "samples_count": 1,
        }
        return recognizer

    def test_database_failure_after_vector_success_does_not_return_success(self):
        recognizer = self.recognizer()
        with patch("api.services.enrollment.departments.get_active_department", return_value={"id": "department-a"}), \
             patch("api.services.enrollment.insert_biometric_identity", return_value=METADATA), \
             patch("api.services.enrollment.mark_enrollment_vector_committed", side_effect=OSError("db unavailable")), \
             patch("api.services.enrollment.activate_biometric_enrollment") as activate:
            with self.assertRaises(DomainError) as caught:
                enroll_person(recognizer, USER, COMMAND, np.zeros((2, 2, 3)))
        self.assertEqual(caught.exception.status_code, 503)
        activate.assert_not_called()

    def test_retry_uses_same_deterministic_vector_point(self):
        recognizer = self.recognizer()
        active = {**METADATA, "operation_state": "active"}
        with patch("api.services.enrollment.departments.get_active_department", return_value={"id": "department-a"}), \
             patch("api.services.enrollment.insert_biometric_identity", side_effect=[METADATA, active]), \
             patch("api.services.enrollment.mark_enrollment_vector_committed"), \
             patch("api.services.enrollment.activate_biometric_enrollment"):
            enroll_person(recognizer, USER, COMMAND, np.zeros((2, 2, 3)))
            enroll_person(recognizer, USER, COMMAND, np.zeros((2, 2, 3)))
        calls = recognizer.commit_enrollment.call_args_list
        self.assertEqual(calls[0].kwargs["point_id"], calls[1].kwargs["point_id"])
        self.assertEqual(calls[0].kwargs["idempotency_key"], "request-fixed-1")

    def test_append_sample_uses_existing_scoped_person(self):
        recognizer = self.recognizer()
        record = {
            "person_id": "person-a", "department_id": "department-a",
            "display_name": "Alice", "person_type": "student",
        }
        user = {**USER, "organization_role": "department_admin", "department_ids": ["department-a"]}
        with patch("api.services.enrollment.identities.get_active_person_for_sample", return_value=record) as lookup, \
             patch("api.services.enrollment.identities.record_sample_added") as audit:
            result = append_person_sample(
                recognizer, user, "person-a", np.zeros((2, 2, 3)), "sample-request-1"
            )
        lookup.assert_called_once_with("person-a", "org-a", ["department-a"])
        audit.assert_called_once_with("org-a", "department-a", "person-a", "admin-a", 1)
        self.assertEqual(result.person_id, "person-a")

    def test_append_sample_rejects_person_outside_scope(self):
        recognizer = self.recognizer()
        with patch("api.services.enrollment.identities.get_active_person_for_sample", return_value=None):
            with self.assertRaises(DomainError) as caught:
                append_person_sample(recognizer, USER, "person-b", np.zeros((2, 2, 3)))
        self.assertEqual(caught.exception.status_code, 404)
        recognizer.prepare_enrollment.assert_not_called()

    def test_process_termination_pending_record_without_vector_is_failed(self):
        store = MagicMock()
        store.verify_enrollment.return_value = False
        recognizer = MagicMock(vector_store=store)
        operation = {
            "id": "operation-a", "organization_id": "org-a", "person_id": "person-a",
            "identity_record_id": "record-a", "idempotency_key": "request-1",
            "vector_point_id": "point-a", "state": "pending",
        }
        with patch("api.services.enrollment_reconciliation.list_incomplete_enrollments", return_value=[operation]), \
             patch("api.services.enrollment_reconciliation.fail_biometric_enrollment") as fail, \
             patch("api.services.enrollment_reconciliation.list_enrollment_reconciliation_scope", return_value=[]):
            reconcile_biometric_enrollments(recognizer)
        fail.assert_called_once_with("operation-a", "org-a", "Reconciliation found no verified vector")

    def test_partial_vector_write_is_verified_and_activated(self):
        store = MagicMock()
        store.verify_enrollment.return_value = True
        recognizer = MagicMock(vector_store=store)
        operation = {
            "id": "operation-a", "organization_id": "org-a", "person_id": "person-a",
            "identity_record_id": "record-a", "idempotency_key": "request-1",
            "vector_point_id": "point-a", "state": "failed",
        }
        with patch("api.services.enrollment_reconciliation.list_incomplete_enrollments", return_value=[operation]), \
             patch("api.services.enrollment_reconciliation.mark_enrollment_vector_committed") as committed, \
             patch("api.services.enrollment_reconciliation.activate_biometric_enrollment") as active, \
             patch("api.services.enrollment_reconciliation.list_enrollment_reconciliation_scope", return_value=[]):
            reconcile_biometric_enrollments(recognizer)
        committed.assert_called_once_with("operation-a", "org-a")
        active.assert_called_once_with("operation-a", "org-a")

    def test_reconciliation_removes_orphan_and_fails_missing_active_record(self):
        store = MagicMock()
        store.list_identities.return_value = [{"id": "orphan"}]
        recognizer = MagicMock(vector_store=store)
        scope = [{"organization_id": "org-a", "person_id": "missing", "enrollment_state": "active"}]
        with patch("api.services.enrollment_reconciliation.list_incomplete_enrollments", return_value=[]), \
             patch("api.services.enrollment_reconciliation.list_enrollment_reconciliation_scope", return_value=scope), \
             patch("api.services.enrollment_reconciliation.has_current_biometric_identity", return_value=False), \
             patch("api.services.enrollment_reconciliation.mark_active_enrollment_inconsistent") as inconsistent:
            reconcile_biometric_enrollments(recognizer)
        store.delete_person.assert_called_once_with("org-a", "orphan")
        inconsistent.assert_called_once_with("org-a", "missing")

    def test_reconciliation_never_deletes_pending_enrollment_vector(self):
        store = MagicMock()
        store.list_identities.return_value = [{"id": "pending-person"}]
        recognizer = MagicMock(vector_store=store)
        scope = [{
            "organization_id": "org-a", "person_id": "pending-person",
            "enrollment_state": "pending",
        }]
        with patch("api.services.enrollment_reconciliation.list_incomplete_enrollments", return_value=[]), \
             patch("api.services.enrollment_reconciliation.list_enrollment_reconciliation_scope", return_value=scope), \
             patch("api.services.enrollment_reconciliation.has_current_biometric_identity") as recheck:
            reconcile_biometric_enrollments(recognizer)
        store.delete_person.assert_not_called()
        recheck.assert_not_called()

    def test_reconciliation_rechecks_late_database_record_before_vector_delete(self):
        store = MagicMock()
        store.list_identities.return_value = [{"id": "new-person"}]
        recognizer = MagicMock(vector_store=store)
        scope = [{"organization_id": "org-a", "person_id": "active", "enrollment_state": "active"}]
        with patch("api.services.enrollment_reconciliation.list_incomplete_enrollments", return_value=[]), \
             patch("api.services.enrollment_reconciliation.list_enrollment_reconciliation_scope", return_value=scope), \
             patch("api.services.enrollment_reconciliation.has_current_biometric_identity", return_value=True) as recheck, \
             patch("api.services.enrollment_reconciliation.mark_active_enrollment_inconsistent"):
            reconcile_biometric_enrollments(recognizer)
        recheck.assert_called_once_with("org-a", "new-person")
        store.delete_person.assert_not_called()


if __name__ == "__main__":
    unittest.main()
