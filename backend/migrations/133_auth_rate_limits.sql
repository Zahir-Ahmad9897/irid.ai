-- Shared pre-authentication abuse counters. Never store raw IPs or emails.
CREATE TABLE IF NOT EXISTS auth_rate_limit_counters (
    scope TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    hits INTEGER NOT NULL CHECK (hits >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (scope, key_hash)
);
CREATE INDEX IF NOT EXISTS auth_rate_limit_expiry_idx
    ON auth_rate_limit_counters (expires_at);
