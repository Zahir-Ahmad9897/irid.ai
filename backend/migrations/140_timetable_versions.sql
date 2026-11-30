-- Applied timetable history (FR-TIMETABLE-VERSION-001). Every apply or restore
-- records one immutable version holding exactly the rows that were applied, so
-- an administrator can see what was live and restore an earlier timetable
-- through the same validation as a new apply. Entries created by an apply point
-- at their version; older entries keep version_id NULL.
CREATE TABLE IF NOT EXISTS timetable_versions (
  id uuid PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_ids uuid[] NOT NULL CHECK (cardinality(department_ids) > 0),
  source text NOT NULL CHECK (source IN ('generated', 'restored')),
  restored_from uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  entry_count integer NOT NULL CHECK (entry_count >= 0),
  sessions jsonb NOT NULL CHECK (jsonb_typeof(sessions) = 'array')
);
CREATE INDEX IF NOT EXISTS timetable_versions_recent_idx
  ON timetable_versions (organization_id, created_at DESC);

ALTER TABLE timetable_entries
  ADD COLUMN IF NOT EXISTS version_id uuid REFERENCES timetable_versions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS timetable_entries_version_idx
  ON timetable_entries (version_id) WHERE version_id IS NOT NULL;

-- Tables created after 134 do not get its automatic policies.
ALTER TABLE timetable_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE timetable_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS iridai_scope_guard ON timetable_versions;
DROP POLICY IF EXISTS iridai_scoped_access ON timetable_versions;
CREATE POLICY iridai_scope_guard ON timetable_versions AS RESTRICTIVE FOR ALL
  USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text));
CREATE POLICY iridai_scoped_access ON timetable_versions FOR ALL
  USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text));

-- Every role that can write timetable entries (and the table's owner when it
-- is not the migration role) needs the same access to versions; see 138/139.
DO $$
DECLARE
  writer text;
BEGIN
  FOR writer IN
    SELECT DISTINCT pg_get_userbyid(acl.grantee)
      FROM pg_class AS entries, aclexplode(entries.relacl) AS acl
     WHERE entries.oid = 'timetable_entries'::regclass
       AND acl.privilege_type = 'INSERT'
       AND acl.grantee <> 0
       AND acl.grantee <> entries.relowner
    UNION
    SELECT pg_get_userbyid(relowner) FROM pg_class
     WHERE oid = 'timetable_entries'::regclass AND pg_get_userbyid(relowner) <> current_user
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON timetable_versions TO %I', writer);
  END LOOP;
END
$$;
