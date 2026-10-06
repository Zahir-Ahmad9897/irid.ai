CREATE TABLE IF NOT EXISTS organization_retention_policies (
    organization_id TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
    recognition_log_days INTEGER NOT NULL DEFAULT 30 CHECK (recognition_log_days BETWEEN 1 AND 3650),
    audit_event_days INTEGER NOT NULL DEFAULT 90 CHECK (audit_event_days BETWEEN 1 AND 3650),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS system_logs_retention_idx ON system_logs (organization_id, timestamp);
CREATE INDEX IF NOT EXISTS tenant_audit_retention_idx ON tenant_audit_events (organization_id, occurred_at);
