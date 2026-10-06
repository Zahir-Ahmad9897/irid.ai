-- Transaction-local tenant context used by future Row-Level Security policies.
-- Application pools must set this through their scoped transaction helpers.
CREATE OR REPLACE FUNCTION iridai_current_tenant()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('iridai.tenant_id', true), '');
$$;

CREATE OR REPLACE FUNCTION iridai_tenant_matches(candidate TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT iridai_current_tenant() IS NOT NULL
       AND candidate = iridai_current_tenant();
$$;
