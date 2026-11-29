from pathlib import Path

from src import retention


def test_retention_uses_tenant_policy_and_does_not_touch_identities(monkeypatch):
    captured = []

    class Result:
        def fetchall(self):
            return [(1,)]

    class Conn:
        def execute(self, query, params=None):
            captured.append(query)
            return Result()

    class Context:
        def __enter__(self):
            return Conn()

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(retention, "get_db", lambda: Context())
    assert retention.purge_expired_records() == {
        "system_logs": 1, "tenant_audit_events": 1, "recognition_events": 1, "edge_messages": 1,
    }
    tenant_queries = [query for query in captured if "edge_messages" not in query]
    assert all("organization_retention_policies" in query for query in tenant_queries)
    # Idempotency keys are not personal data and expire after the edge buffering window.
    assert any("edge_messages" in query and "1 day" in query for query in captured)
    assert all("DELETE FROM" in query for query in captured)
    assert all("biometric_identities" not in query for query in captured)


def test_migration_defines_bounded_tenant_retention():
    migration = (Path(__file__).resolve().parents[1] / "migrations/103_data_retention.sql").read_text()
    assert "organization_id TEXT PRIMARY KEY" in migration
    assert "recognition_log_days" in migration
    assert "audit_event_days" in migration
