-- Preserve rejected/deleted attendance as audit-visible terminal states while
-- excluding them from finalized academic calculations.
ALTER TABLE class_sessions
  DROP CONSTRAINT IF EXISTS class_sessions_state_check;

ALTER TABLE class_sessions
  ADD CONSTRAINT class_sessions_state_check
  CHECK (state IN ('scheduled', 'active', 'review', 'finalized', 'cancelled', 'rejected', 'deleted'));

ALTER TABLE class_sessions
  ADD COLUMN IF NOT EXISTS rejected_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS deleted_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

ALTER TABLE class_sessions
  DROP CONSTRAINT IF EXISTS class_sessions_disposition_check;

ALTER TABLE class_sessions
  ADD CONSTRAINT class_sessions_disposition_check CHECK (
    (state <> 'rejected' OR (
      rejected_by_user_id IS NOT NULL AND rejected_at IS NOT NULL
      AND LENGTH(BTRIM(rejection_reason)) BETWEEN 5 AND 2000
    ))
    AND
    (state <> 'deleted' OR (
      deleted_by_user_id IS NOT NULL AND deleted_at IS NOT NULL
      AND LENGTH(BTRIM(deletion_reason)) BETWEEN 5 AND 2000
    ))
  );

CREATE INDEX IF NOT EXISTS class_sessions_disposition_audit_idx
  ON class_sessions (organization_id, teacher_id, state, created_at DESC)
  WHERE state IN ('rejected', 'deleted');
