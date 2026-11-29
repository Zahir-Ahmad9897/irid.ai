-- Fail-closed isolation for all existing tenant-keyed public tables, including
-- Better Auth organization tables. Authentication/maintenance use a separate
-- trusted pool; operational connections must be non-owner NOBYPASSRLS roles.
CREATE FUNCTION iridai_reference_in_scope(parent_table regclass, parent_key name,
                                          parent_value text, tenant_column name)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE allowed boolean; key_type text;
BEGIN
  IF parent_value IS NULL THEN RETURN true; END IF;
  IF tenant_column NOT IN ('organization_id','organizationId')
     AND NOT (parent_table='public.organization'::regclass AND tenant_column='id')
  THEN RETURN false; END IF;
  -- Identifiers are quoted; values are parameters. Return only an ownership
  -- boolean, never a row. The migration/control owner has BYPASSRLS so foreign
  -- key checks do not recursively re-enter policies on cyclic relationships.
  SELECT format_type(atttypid,atttypmod) INTO key_type FROM pg_attribute
    WHERE attrelid=parent_table AND attname=parent_key AND NOT attisdropped;
  IF key_type IS NULL THEN RETURN false; END IF;
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s WHERE %I=$1::%s AND %I::text=public.iridai_current_tenant())', parent_table,parent_key,key_type,tenant_column)
    INTO allowed USING parent_value;
  RETURN allowed;
END $$;

DO $$
DECLARE
  item RECORD;
  parent RECORD;
  protected OID[] := ARRAY[]::OID[];
  changed BOOLEAN;
  predicate TEXT;
BEGIN
  FOR item IN
    SELECT c.oid,c.relname,a.attname
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND (a.attname IN ('organization_id','organizationId')
           OR (c.relname='organization' AND a.attname='id'))
  LOOP
    predicate := format('iridai_tenant_matches(%I::text)', item.attname);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', item.relname);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', item.relname);
    -- A restrictive policy prevents old permissive policies from bypassing scope.
    EXECUTE format('CREATE POLICY iridai_scope_guard ON %I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)', item.relname,predicate,predicate);
    EXECUTE format('CREATE POLICY iridai_scoped_access ON %I FOR ALL USING (%s) WITH CHECK (%s)', item.relname,predicate,predicate);
    protected := array_append(protected,item.oid);
  END LOOP;

  -- Child tables such as attendance_records are tenant-owned through a foreign
  -- key. Resolve outward from already protected parents so policy references
  -- form an acyclic graph. Parent RLS applies inside each EXISTS subquery.
  LOOP
    changed := false;
    FOR item IN
      SELECT DISTINCT ON (fk.conrelid) fk.conrelid AS oid,c.relname,
        p.relname AS parent_name,ca.attname AS child_key,pa.attname AS parent_key
      FROM pg_constraint fk
      JOIN pg_class c ON c.oid=fk.conrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_class p ON p.oid=fk.confrelid
      JOIN pg_attribute ca ON ca.attrelid=c.oid AND ca.attnum=fk.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid=p.oid AND pa.attnum=fk.confkey[1]
      WHERE fk.contype='f' AND n.nspname='public'
        AND array_length(fk.conkey,1)=1
        AND fk.confrelid=ANY(protected) AND NOT fk.conrelid=ANY(protected)
      ORDER BY fk.conrelid,fk.oid
    LOOP
      predicate := format('EXISTS (SELECT 1 FROM %I AS tenant_parent WHERE tenant_parent.%I=%I.%I)', item.parent_name,item.parent_key,item.relname,item.child_key);
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',item.relname);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',item.relname);
      EXECUTE format('CREATE POLICY iridai_scope_guard ON %I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)',item.relname,predicate,predicate);
      EXECUTE format('CREATE POLICY iridai_scoped_access ON %I FOR ALL USING (%s) WITH CHECK (%s)',item.relname,predicate,predicate);
      protected := array_append(protected,item.oid);
      changed := true;
    END LOOP;
    EXIT WHEN NOT changed;
  END LOOP;

  -- A child must not associate tenant A's offering with tenant B's person even
  -- when both IDs are known. Check every direct tenant-parent foreign key, not
  -- only the single acyclic parent chosen for read visibility above.
  FOR item IN SELECT oid,relname FROM pg_class WHERE oid=ANY(protected)
  LOOP
    predicate := 'true';
    FOR parent IN
      SELECT p.oid AS parent_oid,ca.attname AS child_key,pa.attname AS parent_key,ta.attname AS tenant_key
      FROM pg_constraint fk JOIN pg_class p ON p.oid=fk.confrelid
      JOIN pg_attribute ca ON ca.attrelid=fk.conrelid AND ca.attnum=fk.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid=p.oid AND pa.attnum=fk.confkey[1]
      JOIN pg_attribute ta ON ta.attrelid=p.oid AND NOT ta.attisdropped
        AND (ta.attname IN ('organization_id','organizationId') OR (p.relname='organization' AND ta.attname='id'))
      WHERE fk.contype='f' AND fk.conrelid=item.oid AND array_length(fk.conkey,1)=1
    LOOP
      predicate := predicate || format(' AND iridai_reference_in_scope(%L::regclass,%L::name,%I::text,%L::name)',parent.parent_oid::regclass::text,parent.parent_key,parent.child_key,parent.tenant_key);
    END LOOP;
    EXECUTE format('CREATE POLICY iridai_reference_guard ON %I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)',item.relname,predicate,predicate);
  END LOOP;
END $$;
