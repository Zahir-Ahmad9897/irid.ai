-- Baseline missing from older checkouts. Existing operational data is retained.
CREATE TABLE IF NOT EXISTS system_logs (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(), camera TEXT NOT NULL,
 name TEXT, status TEXT NOT NULL, confidence DOUBLE PRECISION
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(), action TEXT NOT NULL,
 target TEXT, actor TEXT NOT NULL
);
