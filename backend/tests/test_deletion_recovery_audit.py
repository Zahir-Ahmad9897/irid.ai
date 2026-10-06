import json
import os
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from api.repositories.biometric_operations import complete_recovered


class Result:
    def __init__(self, row=None):
        self.row = row

    def fetchone(self):
        return self.row


class Connection:
    def __init__(self):
        self.statements = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, sql, params=None):
        self.statements.append((" ".join(sql.split()), params))
        if sql.startswith("SELECT department_id"):
            return Result({"department_id": "department-a", "display_name": "Alice"})
        return Result()


def test_recovered_deletion_writes_attributable_audit_in_completion_transaction():
    connection = Connection()
    operation = {
        "id": "operation-a",
        "organization_id": "organization-a",
        "identity_record_id": "identity-a",
        "person_id": "person-a",
        "requested_by": "admin-a",
        "reason": "User requested removal",
    }

    with patch("api.repositories.biometric_operations.get_db", return_value=connection):
        complete_recovered(operation)

    audit = next(item for item in connection.statements if "INSERT INTO tenant_audit_events" in item[0])
    params = audit[1]
    assert params[0:4] == ("organization-a", "department-a", "admin-a", "identity-a")
    assert json.loads(params[4]) == {
        "name": "Alice", "operationId": "operation-a", "recovered": True,
    }
    assert params[5] == "User requested removal"
