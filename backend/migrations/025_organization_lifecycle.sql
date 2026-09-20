ALTER TABLE organization
    ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS lifecycle_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS lifecycle_changed_by_user_id TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'organization_lifecycle_status_check'
           AND conrelid = 'organization'::regclass
    ) THEN
        ALTER TABLE organization
            ADD CONSTRAINT organization_lifecycle_status_check
            CHECK (lifecycle_status IN ('active','suspended','deletion_requested','quarantined'));
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS platform_organization_lifecycle_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL,
    organization_name TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('SUSPEND_ORGANIZATION','RESTORE_ORGANIZATION','REQUEST_DELETION','QUARANTINE_ORGANIZATION','PURGE_ORGANIZATION')),
    previous_status TEXT,
    new_status TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 500),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS organization_lifecycle_status_idx
    ON organization (lifecycle_status, lifecycle_changed_at DESC);
CREATE INDEX IF NOT EXISTS platform_organization_lifecycle_audit_idx
    ON platform_organization_lifecycle_audit (organization_id, occurred_at DESC);
