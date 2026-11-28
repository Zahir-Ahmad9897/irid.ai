ALTER TABLE obe_assessment_moderations
  ADD COLUMN IF NOT EXISTS reviewer_role TEXT NOT NULL DEFAULT 'department_approver',
  ADD COLUMN IF NOT EXISTS prepared_by TEXT REFERENCES "user"(id);

ALTER TABLE obe_assessment_moderations
  DROP CONSTRAINT IF EXISTS obe_assessment_moderations_offering_id_revision_stage_key;

ALTER TABLE obe_assessment_moderations
  ADD CONSTRAINT obe_moderation_reviewer_role_check
    CHECK (reviewer_role IN ('subject_expert','qec_reviewer','department_approver')),
  ADD CONSTRAINT obe_moderation_role_unique
    UNIQUE (offering_id, revision, stage, reviewer_role);

CREATE INDEX obe_moderation_approval_idx
  ON obe_assessment_moderations(offering_id, revision, stage, decision, reviewer_role);
