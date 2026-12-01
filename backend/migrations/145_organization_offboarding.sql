-- FR-TENANT-OFFBOARD-001: record organization data exports in the platform
-- lifecycle audit (it has no foreign key to organization, so it survives the
-- purge as proof). Permanent deletion requires an export recorded after the
-- suspension. details holds row counts only, never personal data.
ALTER TABLE platform_organization_lifecycle_audit
  ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE constraint_name text;
BEGIN
  SELECT conname INTO constraint_name FROM pg_constraint
   WHERE conrelid = 'platform_organization_lifecycle_audit'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%SUSPEND_ORGANIZATION%';
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE platform_organization_lifecycle_audit DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

ALTER TABLE platform_organization_lifecycle_audit
  ADD CONSTRAINT platform_organization_lifecycle_audit_action_check
  CHECK (action IN ('SUSPEND_ORGANIZATION','RESTORE_ORGANIZATION','REQUEST_DELETION','QUARANTINE_ORGANIZATION','PURGE_ORGANIZATION','EXPORT_ORGANIZATION'));

CREATE INDEX IF NOT EXISTS platform_organization_lifecycle_export_idx
  ON platform_organization_lifecycle_audit (organization_id, occurred_at DESC)
  WHERE action = 'EXPORT_ORGANIZATION';
