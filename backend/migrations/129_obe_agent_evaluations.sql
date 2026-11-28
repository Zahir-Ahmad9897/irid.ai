CREATE TABLE obe_agent_evaluation_cases (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  source_workflow_id UUID NOT NULL REFERENCES obe_agent_workflows(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 3 AND 200),
  workflow_type TEXT NOT NULL CHECK (workflow_type IN ('course_review','accreditation_review')),
  input_payload JSONB NOT NULL,
  expectations JSONB NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','retired')),
  created_by TEXT NOT NULL REFERENCES "user"(id),
  approved_by TEXT REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  CHECK ((state='approved')=(approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  UNIQUE (organization_id, name)
);

CREATE TABLE obe_agent_evaluation_runs (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES obe_agent_evaluation_cases(id) ON DELETE RESTRICT,
  requested_by TEXT NOT NULL REFERENCES "user"(id),
  passed BOOLEAN NOT NULL,
  failures JSONB NOT NULL,
  result_summary JSONB NOT NULL,
  agent_version TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  model_provider TEXT NOT NULL,
  model_name TEXT,
  policy_version INTEGER,
  calculation_version TEXT NOT NULL,
  input_hash TEXT CHECK (input_hash IS NULL OR input_hash ~ '^[a-f0-9]{64}$'),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX obe_agent_evaluation_case_scope_idx ON obe_agent_evaluation_cases(organization_id,state,created_at DESC);
CREATE INDEX obe_agent_evaluation_run_scope_idx ON obe_agent_evaluation_runs(organization_id,case_id,created_at DESC);
CREATE TRIGGER obe_agent_evaluation_cases_immutable BEFORE UPDATE ON obe_agent_evaluation_cases
  FOR EACH ROW WHEN (OLD.state='approved') EXECUTE FUNCTION reject_policy_mutation();
