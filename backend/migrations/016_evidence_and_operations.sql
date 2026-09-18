ALTER TABLE obe_course_files
  ADD COLUMN approval_snapshot JSONB,
  ADD COLUMN calculation_version TEXT;

UPDATE obe_course_files
SET approval_snapshot = jsonb_build_object(
      'attainment', NULL,
      'legacyDocument', document,
      'migrationNote', 'Reopen and approve to calculate a verified snapshot'
    ),
    calculation_version = 'legacy-unverified'
WHERE state = 'approved';

ALTER TABLE obe_course_files ADD CONSTRAINT obe_approval_snapshot_check CHECK (
  state <> 'approved' OR
  (approval_snapshot IS NOT NULL AND calculation_version IS NOT NULL)
);

CREATE TABLE biometric_operations (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  identity_record_id UUID NOT NULL REFERENCES biometric_identity_records(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL CHECK (operation IN ('delete')),
  state TEXT NOT NULL CHECK (state IN ('requested','vector_deleted','completed','failed')),
  requested_by TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(identity_record_id, operation)
);

CREATE INDEX biometric_operations_recovery_idx
  ON biometric_operations(state, updated_at) WHERE state <> 'completed';

ALTER TABLE organization_entitlements
  ADD COLUMN tier TEXT NOT NULL DEFAULT 'standard'
    CHECK (tier IN ('starter','standard','enterprise')),
  ADD COLUMN limits JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE organization_entitlements ADD CONSTRAINT entitlement_limits_object_check
  CHECK (jsonb_typeof(limits) = 'object');
