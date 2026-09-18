ALTER TABLE people ADD COLUMN IF NOT EXISTS enrolled_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT;
ALTER TABLE biometric_identity_records ADD COLUMN IF NOT EXISTS person_id UUID REFERENCES people(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS biometric_identity_person_idx
    ON biometric_identity_records (organization_id, person_id) WHERE person_id IS NOT NULL AND archived_at IS NULL;
