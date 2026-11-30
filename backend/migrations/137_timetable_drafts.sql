-- Latest generated timetable per owner and data source (FR-TIMETABLE-DRAFT-001).
-- The timetable worker writes it in the same transaction that completes a
-- successful job, so a finished result survives browser storage loss, other
-- devices, logout and job retention. It is kept until its owner deletes it or a
-- newer successful generation replaces it. owner_key is the gateway-stamped
-- identity used by timetable_generation_jobs.
CREATE TABLE IF NOT EXISTS timetable_drafts (
  owner_key text NOT NULL,
  data_source text NOT NULL CHECK (data_source IN ('manual', 'system')),
  job_id uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  sessions jsonb NOT NULL CHECK (jsonb_typeof(sessions) = 'array'),
  warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
  edited_rows jsonb CHECK (edited_rows IS NULL OR jsonb_typeof(edited_rows) = 'array'),
  applied boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_key, data_source)
);
