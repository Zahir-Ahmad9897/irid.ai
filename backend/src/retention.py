"""Tenant-scoped retention enforcement for privacy-sensitive operational data."""

from .db import get_db


def purge_expired_records() -> dict[str, int]:
    """Delete only expired tenant events; identities and active audit controls are untouched."""
    with get_db() as conn:
        logs = conn.execute(
            """DELETE FROM system_logs s
               USING organization_retention_policies p
               WHERE s.organization_id = p.organization_id
                 AND s.timestamp < NOW() - make_interval(days => p.recognition_log_days)
               RETURNING s.id"""
        ).fetchall()
        audits = conn.execute(
            """DELETE FROM tenant_audit_events a
               USING organization_retention_policies p
               WHERE a.organization_id = p.organization_id
                 AND a.occurred_at < NOW() - make_interval(days => p.audit_event_days)
               RETURNING a.id"""
        ).fetchall()
        events = conn.execute(
            """DELETE FROM recognition_events e
               USING organization_retention_policies p
               WHERE e.organization_id = p.organization_id
                 AND e.decided_at < NOW() - make_interval(days => p.recognition_event_days)
               RETURNING e.id"""
        ).fetchall()
        # Idempotency keys only need to outlive the edge buffering window.
        messages = conn.execute(
            "DELETE FROM edge_messages WHERE received_at < NOW() - INTERVAL '1 day' RETURNING message_id"
        ).fetchall()
    return {"system_logs": len(logs), "tenant_audit_events": len(audits),
            "recognition_events": len(events), "edge_messages": len(messages)}
