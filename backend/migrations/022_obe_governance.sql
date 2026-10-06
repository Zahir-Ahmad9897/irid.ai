-- Versioned OBE governance. Published records are immutable; operational records
-- retain explicit human ownership and evidence provenance.
CREATE TABLE obe_programs (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{1,40}$'),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  award_level TEXT NOT NULL CHECK (char_length(award_level) BETWEEN 1 AND 100),
  archived_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (department_id, code), UNIQUE (organization_id, id)
);

CREATE TABLE obe_program_versions (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  program_id UUID NOT NULL REFERENCES obe_programs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published','retired')),
  effective_from DATE NOT NULL,
  source TEXT NOT NULL CHECK (char_length(source) BETWEEN 1 AND 2000),
  peos JSONB NOT NULL DEFAULT '[]'::jsonb,
  plos JSONB NOT NULL DEFAULT '[]'::jsonb,
  curriculum JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL REFERENCES "user"(id),
  approved_by TEXT REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  UNIQUE (program_id, version), UNIQUE (organization_id, id),
  CHECK ((state = 'published') = (approved_by IS NOT NULL AND published_at IS NOT NULL))
);

CREATE TABLE obe_course_specifications (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  program_version_id UUID NOT NULL REFERENCES obe_program_versions(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','retired')),
  specification JSONB NOT NULL,
  source TEXT NOT NULL CHECK (char_length(source) BETWEEN 1 AND 2000),
  created_by TEXT NOT NULL REFERENCES "user"(id),
  approved_by TEXT REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  UNIQUE (course_id, program_version_id, version), UNIQUE (organization_id, id),
  CHECK ((state = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

ALTER TABLE course_offerings ADD COLUMN IF NOT EXISTS obe_course_specification_id UUID REFERENCES obe_course_specifications(id) ON DELETE RESTRICT;

CREATE TABLE obe_evidence_items (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  offering_id UUID REFERENCES course_offerings(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('course_outline','assessment','rubric','moderation','result','minutes','cqi','other')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  reference TEXT NOT NULL CHECK (char_length(reference) BETWEEN 1 AND 2000),
  content_hash TEXT CHECK (content_hash IS NULL OR content_hash ~ '^[a-fA-F0-9]{64}$'),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE obe_cqi_actions (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
  outcome_code TEXT NOT NULL CHECK (char_length(outcome_code) BETWEEN 1 AND 40),
  root_cause TEXT NOT NULL CHECK (char_length(root_cause) BETWEEN 1 AND 4000),
  action TEXT NOT NULL CHECK (char_length(action) BETWEEN 1 AND 4000),
  owner_user_id TEXT REFERENCES "user"(id),
  due_on DATE,
  state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','approved','in_progress','verification','effective','ineffective','closed')),
  success_measure TEXT NOT NULL CHECK (char_length(success_measure) BETWEEN 1 AND 2000),
  baseline JSONB NOT NULL DEFAULT '{}'::jsonb,
  follow_up JSONB,
  evidence_ids UUID[] NOT NULL DEFAULT '{}',
  proposed_by TEXT NOT NULL REFERENCES "user"(id),
  approved_by TEXT REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE obe_assessment_moderations (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  stage TEXT NOT NULL CHECK (stage IN ('pre_assessment','post_assessment')),
  decision TEXT NOT NULL CHECK (decision IN ('approved','changes_requested')),
  checklist JSONB NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000),
  moderated_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (offering_id, revision, stage)
);

CREATE INDEX obe_program_scope_idx ON obe_programs(organization_id, department_id) WHERE archived_at IS NULL;
CREATE INDEX obe_program_version_idx ON obe_program_versions(program_id, version DESC);
CREATE INDEX obe_course_spec_idx ON obe_course_specifications(course_id, program_version_id, version DESC);
CREATE INDEX obe_evidence_scope_idx ON obe_evidence_items(organization_id, offering_id, created_at DESC);
CREATE INDEX obe_cqi_scope_idx ON obe_cqi_actions(organization_id, offering_id, state);

CREATE TRIGGER obe_program_versions_immutable BEFORE UPDATE ON obe_program_versions
  FOR EACH ROW WHEN (OLD.state = 'published') EXECUTE FUNCTION reject_policy_mutation();
CREATE TRIGGER obe_course_specifications_immutable BEFORE UPDATE ON obe_course_specifications
  FOR EACH ROW WHEN (OLD.state = 'approved') EXECUTE FUNCTION reject_policy_mutation();
