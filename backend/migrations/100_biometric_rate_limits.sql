-- Shared, tenant-aware limits for expensive biometric work. These tables contain
-- operational identifiers and counters only; image data and embeddings are never stored.
CREATE TABLE IF NOT EXISTS biometric_rate_limit_counters (
    scope_kind TEXT NOT NULL CHECK (scope_kind IN ('tenant', 'user', 'ip')),
    scope_hash TEXT NOT NULL,
    quota_key TEXT NOT NULL,
    bucket_start TIMESTAMPTZ NOT NULL,
    window_seconds INTEGER NOT NULL CHECK (window_seconds > 0),
    request_count INTEGER NOT NULL CHECK (request_count > 0),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (scope_kind, scope_hash, quota_key, bucket_start)
);

CREATE INDEX IF NOT EXISTS biometric_rate_limit_expiry_idx
    ON biometric_rate_limit_counters (expires_at);

CREATE TABLE IF NOT EXISTS biometric_concurrency_leases (
    lease_id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    quota_key TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS biometric_concurrency_scope_idx
    ON biometric_concurrency_leases (organization_id, quota_key, expires_at);
