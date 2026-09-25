import unittest
from api.audit_queries import deletion_audit_query


class AuditScopeTests(unittest.TestCase):
    def test_query_is_tenant_scoped_and_parameterized(self):
        query, params = deletion_audit_query("org-a")
        self.assertIn("FROM tenant_audit_events_scoped", query)
        self.assertIn("organization_id=%s", query)
        self.assertEqual(params, ("org-a",))

    def test_missing_scope_fails_closed(self):
        with self.assertRaises(ValueError):
            deletion_audit_query("")
