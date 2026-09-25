import os
import re
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from fastapi import HTTPException

from api.repositories import identities, logs
from api.routers.logs import get_audit_log


ROWS = [
    {"id": 1, "organization_id": "org-a", "target": "A record"},
    {"id": 2, "organization_id": "org-b", "target": "B secret"},
]


class Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows


class TenantConnection:
    def __init__(self, organization_id):
        self.organization_id = organization_id
        self.calls = []

    def execute(self, query, params):
        self.calls.append((query, params))
        assert "tenant_audit_events_scoped" in query
        assert "organization_id=%s" in query
        assert params[0] == self.organization_id
        return Result([row for row in ROWS if row["organization_id"] == self.organization_id])


@contextmanager
def tenant_db(organization_id):
    yield TenantConnection(organization_id)


class AuditTenantIsolationTests(unittest.TestCase):
    def test_backend_contains_no_unscoped_tenant_audit_select(self):
        backend_api = Path(__file__).resolve().parents[1] / "api"
        offenders = []
        pattern = re.compile(r"\bFROM\s+tenant_audit_events\b(?!_scoped)", re.IGNORECASE)
        for path in backend_api.rglob("*.py"):
            if pattern.search(path.read_text(encoding="utf-8")):
                offenders.append(str(path.relative_to(backend_api)))
        self.assertEqual(offenders, [])

    def test_database_view_is_a_security_barrier(self):
        migration = (Path(__file__).resolve().parents[1] / "migrations" / "102_tenant_scoped_audit_views.sql").read_text(encoding="utf-8")
        self.assertIn("WITH (security_barrier = true)", migration)
        self.assertIn("iridai_tenant_matches(organization_id)", migration)
        self.assertIn("ALTER TABLE tenant_audit_events FORCE ROW LEVEL SECURITY", migration)
        self.assertIn("ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY", migration)
        self.assertIn("FOR SELECT USING (iridai_tenant_matches(organization_id))", migration)

    def test_tenant_cannot_read_or_infer_other_tenant_audit_rows(self):
        with patch("api.repositories.logs.get_tenant_db", tenant_db):
            tenant_a = logs.deletion_audit("org-a")
            tenant_b = logs.deletion_audit("org-b")
        self.assertEqual([row["id"] for row in tenant_a], [1])
        self.assertEqual([row["id"] for row in tenant_b], [2])
        self.assertNotIn("B secret", repr(tenant_a))

    def test_secondary_identity_audit_reader_uses_same_tenant_boundary(self):
        with patch("api.repositories.identities.get_tenant_db", tenant_db):
            rows = identities.list_deletion_events("org-a")
        self.assertEqual([row["id"] for row in rows], [1])

    def test_missing_tenant_scope_fails_closed(self):
        with self.assertRaises(ValueError):
            logs.deletion_audit("")
        with self.assertRaises(ValueError):
            identities.list_deletion_events(None)

    def test_department_admin_cannot_read_organization_audit(self):
        with self.assertRaises(HTTPException) as caught:
            get_audit_log(user={"organization_id": "org-a", "organization_role": "department_admin"})
        self.assertEqual(caught.exception.status_code, 403)

    def test_org_admin_scope_is_taken_only_from_authenticated_principal(self):
        user = {"organization_id": "org-a", "organization_role": "org_admin"}
        with patch("api.routers.logs.svc.deletion_audit", return_value=[]) as service:
            self.assertEqual(get_audit_log(user=user), [])
        service.assert_called_once_with(user)


if __name__ == "__main__":
    unittest.main()
