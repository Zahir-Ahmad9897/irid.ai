ALTER TABLE biometric_identity_records
  ADD COLUMN IF NOT EXISTS enrollment_state TEXT NOT NULL DEFAULT 'active';

ALTER TABLE biometric_identity_records DROP CONSTRAINT IF EXISTS biometric_identity_enrollment_state_check;
ALTER TABLE biometric_identity_records ADD CONSTRAINT biometric_identity_enrollment_state_check
  CHECK (enrollment_state IN ('pending','vector_committed','active','failed','deletion_pending','deleted'));

CREATE TABLE IF NOT EXISTS biometric_enrollment_operations (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  identity_record_id UUID NOT NULL REFERENCES biometric_identity_records(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(128) NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  vector_point_id UUID NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','vector_committed','active','failed')),
  requested_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (organization_id, vector_point_id)
);

CREATE INDEX IF NOT EXISTS biometric_enrollment_recovery_idx
  ON biometric_enrollment_operations (state, updated_at) WHERE state <> 'active';
