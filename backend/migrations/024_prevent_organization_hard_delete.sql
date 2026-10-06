-- Emergency containment: tenant records and audit evidence must never be removed
-- through an ordinary organization DELETE. A future governed purge must explicitly
-- enable the transaction-local escape hatch after retention, export and approval checks.
CREATE OR REPLACE FUNCTION prevent_organization_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_setting('iridai.allow_organization_purge', true) IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'Permanent organization deletion is disabled; use the governed lifecycle workflow.'
            USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS organization_prevent_hard_delete ON organization;
CREATE TRIGGER organization_prevent_hard_delete
BEFORE DELETE ON organization
FOR EACH ROW
EXECUTE FUNCTION prevent_organization_hard_delete();
