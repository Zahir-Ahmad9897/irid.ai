-- Institution-governed accreditation references. The service stores controlled
-- metadata and bounded approved excerpts, not arbitrary uploaded source files.
CREATE TABLE obe_accreditation_references (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  authority TEXT NOT NULL CHECK (authority IN ('HEC','PEC','institution','other')),
  document_code TEXT NOT NULL CHECK (char_length(trim(document_code)) BETWEEN 1 AND 100),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 300),
  version_label TEXT NOT NULL CHECK (char_length(trim(version_label)) BETWEEN 1 AND 100),
  source_reference TEXT NOT NULL CHECK (char_length(trim(source_reference)) BETWEEN 1 AND 2000),
  approved_excerpt TEXT NOT NULL CHECK (char_length(trim(approved_excerpt)) BETWEEN 1 AND 12000),
  effective_from DATE,
  content_hash TEXT CHECK (content_hash IS NULL OR content_hash ~ '^[a-fA-F0-9]{64}$'),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','retired')),
  created_by TEXT NOT NULL REFERENCES "user"(id),
  approved_by TEXT REFERENCES "user"(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  UNIQUE (organization_id, authority, document_code, version_label),
  CHECK ((state = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE INDEX obe_accreditation_reference_scope_idx
  ON obe_accreditation_references (organization_id, state, authority, effective_from DESC);

CREATE TRIGGER obe_accreditation_references_immutable BEFORE UPDATE ON obe_accreditation_references
  FOR EACH ROW WHEN (OLD.state = 'approved') EXECUTE FUNCTION reject_policy_mutation();
