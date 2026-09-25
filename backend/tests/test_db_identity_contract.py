import unittest
import os
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from src.db import insert_biometric_identity


class _Result:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class _Connection:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, sql, _params=None):
        if "MAX((limits->>'maxIdentities')" in sql:
            return _Result({"value": None})
        if "FROM people WHERE" in sql:
            return _Result({"id": "person-1", "department_id": "department-1", "person_type": "student"})
        return _Result()


class IdentityMetadataContractTests(unittest.TestCase):
    def test_registration_number_cannot_change_person_type(self):
        with patch("src.db.get_db", return_value=_Connection()):
            with self.assertRaisesRegex(ValueError, "different person type"):
                insert_biometric_identity(
                    organization_id="organization-1",
                    department_id="department-1",
                    gallery_name="Faculty Member",
                    display_name="Faculty Member",
                    enrolled_by_user_id="admin-1",
                    registration_number="REG-01",
                    person_type="faculty",
                    idempotency_key="request-1",
                    request_fingerprint="a" * 64,
                    vector_point_id="11111111-1111-1111-1111-111111111111",
                    consent_purpose="attendance",
                    consent_legal_basis="consent",
                    consent_policy_version="v1",
                    consent_status="granted",
                )


if __name__ == "__main__":
    unittest.main()
