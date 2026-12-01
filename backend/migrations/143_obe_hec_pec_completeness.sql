-- OBE HEC/PEC completeness (docs/requirements/obe-hec-pec-calculation-rules.md).
-- FR-OBE-FILE-001: course files link best/average/worst sample scripts and
-- solutions as registered evidence of their own type.
ALTER TABLE obe_evidence_items DROP CONSTRAINT IF EXISTS obe_evidence_items_evidence_type_check;
ALTER TABLE obe_evidence_items ADD CONSTRAINT obe_evidence_items_evidence_type_check
  CHECK (evidence_type IN ('course_outline','assessment','rubric','moderation','result','minutes','cqi','sample_script','solution','survey','other'));

-- FR-OBE-PLO-001 / FR-OBE-PEO-001: the accreditation body decides publication
-- rules; PEC programs state the mission their PEOs derive from.
ALTER TABLE obe_program_versions
  ADD COLUMN IF NOT EXISTS accreditation_body TEXT NOT NULL DEFAULT 'other' CHECK (accreditation_body IN ('PEC','HEC','other')),
  ADD COLUMN IF NOT EXISTS mission TEXT CHECK (mission IS NULL OR char_length(mission) BETWEEN 1 AND 4000);

-- FR-OBE-SURVEY-001: indirect assessment instruments. Only aggregated response
-- counts per Likert level are stored, never individual respondents.
CREATE TABLE IF NOT EXISTS obe_survey_results (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  program_id UUID REFERENCES obe_programs(id) ON DELETE CASCADE,
  offering_id UUID REFERENCES course_offerings(id) ON DELETE CASCADE,
  instrument TEXT NOT NULL CHECK (instrument IN ('course_exit','graduating_exit','alumni','employer')),
  period_label TEXT NOT NULL CHECK (char_length(period_label) BETWEEN 1 AND 100),
  collected_on DATE NOT NULL,
  respondents INTEGER NOT NULL CHECK (respondents BETWEEN 1 AND 100000),
  invited INTEGER CHECK (invited IS NULL OR invited >= respondents),
  agree_threshold SMALLINT NOT NULL DEFAULT 4 CHECK (agree_threshold BETWEEN 2 AND 5),
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  evidence_id UUID REFERENCES obe_evidence_items(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((instrument = 'course_exit') = (offering_id IS NOT NULL)),
  CHECK (instrument = 'course_exit' OR program_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS obe_survey_program_idx ON obe_survey_results(organization_id, program_id, instrument, collected_on DESC);
CREATE INDEX IF NOT EXISTS obe_survey_offering_idx ON obe_survey_results(organization_id, offering_id, collected_on DESC);

-- FR-OBE-REMEDIATION-001: individual follow-up for a student who did not
-- attain a CLO/PLO in an offering.
CREATE TABLE IF NOT EXISTS obe_student_remediations (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  outcome_code TEXT NOT NULL CHECK (char_length(outcome_code) BETWEEN 1 AND 40),
  baseline_percentage NUMERIC(6,2) NOT NULL CHECK (baseline_percentage BETWEEN 0 AND 100),
  plan TEXT NOT NULL CHECK (char_length(plan) BETWEEN 5 AND 4000),
  due_on DATE,
  state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','in_progress','attained','not_attained')),
  reassessed_percentage NUMERIC(6,2) CHECK (reassessed_percentage IS NULL OR reassessed_percentage BETWEEN 0 AND 100),
  outcome_note TEXT CHECK (outcome_note IS NULL OR char_length(outcome_note) BETWEEN 5 AND 2000),
  created_by TEXT NOT NULL REFERENCES "user"(id),
  updated_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((state IN ('attained','not_attained')) = (reassessed_percentage IS NOT NULL AND outcome_note IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS obe_remediation_open_idx ON obe_student_remediations(offering_id, student_id, outcome_code)
  WHERE state IN ('planned','in_progress');
CREATE INDEX IF NOT EXISTS obe_remediation_scope_idx ON obe_student_remediations(organization_id, offering_id, state);

-- FR-OBE-COMMITTEE-001: program committee meetings (industrial advisory board,
-- board of studies, ...) with decisions traceable to outcomes and CQI.
CREATE TABLE IF NOT EXISTS obe_committee_meetings (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  program_id UUID NOT NULL REFERENCES obe_programs(id) ON DELETE CASCADE,
  committee TEXT NOT NULL CHECK (committee IN ('industrial_advisory_board','board_of_studies','departmental_obe_committee','qec_review','board_of_faculty','academic_council','other')),
  held_on DATE NOT NULL,
  members_present INTEGER NOT NULL CHECK (members_present BETWEEN 1 AND 500),
  external_members_present INTEGER NOT NULL DEFAULT 0 CHECK (external_members_present BETWEEN 0 AND 500),
  agenda TEXT NOT NULL CHECK (char_length(agenda) BETWEEN 1 AND 4000),
  decisions JSONB NOT NULL CHECK (jsonb_typeof(decisions) = 'array'),
  minutes_evidence_id UUID REFERENCES obe_evidence_items(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (external_members_present <= members_present),
  CHECK (committee <> 'industrial_advisory_board' OR external_members_present >= 1)
);
CREATE INDEX IF NOT EXISTS obe_committee_scope_idx ON obe_committee_meetings(organization_id, program_id, held_on DESC);

-- Tables created after 134 do not get its automatic policies; same access as
-- the existing OBE CQI table for every role that can write it.
DO $$
DECLARE
  item text;
  writer text;
BEGIN
  FOREACH item IN ARRAY ARRAY['obe_survey_results','obe_student_remediations','obe_committee_meetings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', item);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', item);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scope_guard ON %I', item);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scoped_access ON %I', item);
    EXECUTE format('CREATE POLICY iridai_scope_guard ON %I AS RESTRICTIVE FOR ALL USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text))', item);
    EXECUTE format('CREATE POLICY iridai_scoped_access ON %I FOR ALL USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text))', item);
    FOR writer IN
      SELECT DISTINCT pg_get_userbyid(acl.grantee)
        FROM pg_class AS cqi, aclexplode(cqi.relacl) AS acl
       WHERE cqi.oid = 'obe_cqi_actions'::regclass
         AND acl.privilege_type = 'INSERT'
         AND acl.grantee <> 0
         AND acl.grantee <> cqi.relowner
      UNION
      SELECT pg_get_userbyid(relowner) FROM pg_class
       WHERE oid = 'obe_cqi_actions'::regclass AND pg_get_userbyid(relowner) <> current_user
    LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO %I', item, writer);
    END LOOP;
  END LOOP;
END
$$;
