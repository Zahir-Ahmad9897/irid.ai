ALTER TABLE organization_entitlements DROP CONSTRAINT IF EXISTS organization_entitlements_module_key_check;
ALTER TABLE platform_subscription_audit DROP CONSTRAINT IF EXISTS platform_subscription_audit_module_key_check;
CREATE TABLE module_catalog (
 key TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL
);
INSERT INTO module_catalog VALUES
 ('security','Security','Biometric security operations'),
 ('attendance_beta','Attendance','Class sessions, review and reporting'),
 ('assessments','Assessments','Academic gradebook'),
 ('obe','Outcome based education','Outcomes, question marks, attainment and course files');
ALTER TABLE organization_entitlements ADD CONSTRAINT entitlement_module_fk FOREIGN KEY(module_key) REFERENCES module_catalog(key);
-- Preserve existing gradebook access as an explicit entitlement, not a permanent hidden dependency.
INSERT INTO organization_entitlements(organization_id,module_key,status,starts_at,ends_at,changed_by_user_id)
 SELECT organization_id,'assessments',status,starts_at,ends_at,changed_by_user_id
 FROM organization_entitlements WHERE module_key='attendance_beta' ON CONFLICT DO NOTHING;
CREATE TABLE user_active_organizations (
 user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
 organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE
);
CREATE TABLE academic_policy_versions (
 id UUID PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
 name TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 rules JSONB NOT NULL, source TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES "user"(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(organization_id,name,version), UNIQUE(organization_id,id)
);
ALTER TABLE course_offerings ADD COLUMN policy_id UUID;
ALTER TABLE course_offerings ADD CONSTRAINT offering_policy_tenant_fk
 FOREIGN KEY(organization_id,policy_id) REFERENCES academic_policy_versions(organization_id,id);
ALTER TABLE class_sessions ADD COLUMN policy_id UUID;
ALTER TABLE class_sessions ADD CONSTRAINT session_policy_tenant_fk
 FOREIGN KEY(organization_id,policy_id) REFERENCES academic_policy_versions(organization_id,id);
CREATE TABLE obe_course_files (
 id UUID PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
 offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved')),
 document JSONB NOT NULL, approved_by TEXT REFERENCES "user"(id), approved_at TIMESTAMPTZ,
 updated_by TEXT NOT NULL REFERENCES "user"(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(organization_id,offering_id),
 CHECK ((state='approved')=(approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE TABLE obe_revisions (
 file_id UUID NOT NULL REFERENCES obe_course_files(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, document JSONB NOT NULL, state TEXT NOT NULL,
 actor_id TEXT NOT NULL REFERENCES "user"(id), occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(file_id,revision)
);
CREATE TABLE academic_component_scores (
 offering_id UUID NOT NULL REFERENCES course_offerings(id),
 student_id UUID NOT NULL REFERENCES people(id), component_code TEXT NOT NULL,
 score NUMERIC(12,4) NOT NULL CHECK(score>=0), max_score NUMERIC(12,4) NOT NULL CHECK(max_score>0),
 updated_by_user_id TEXT NOT NULL REFERENCES "user"(id),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(offering_id,student_id,component_code), CHECK(score<=max_score)
);
CREATE INDEX obe_organization_idx ON obe_course_files(organization_id,offering_id);
ALTER TABLE gradebook_submissions DROP CONSTRAINT IF EXISTS gradebook_submissions_check;
ALTER TABLE gradebook_submissions ADD CONSTRAINT gradebook_window_order CHECK(editable_until>=first_submitted_at);
CREATE FUNCTION reject_policy_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Policy versions are immutable; publish a new version'; END; $$;
CREATE TRIGGER policy_versions_immutable BEFORE UPDATE ON academic_policy_versions
 FOR EACH ROW EXECUTE FUNCTION reject_policy_mutation();
