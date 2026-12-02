-- FR-BILLING-INVOICE-001: manual invoicing for universities.
-- A super admin creates invoices (draft), issues them (number assigned),
-- records payments received by bank transfer, cheque or cash, or voids them.
-- University administrators can read their own issued invoices.
-- Non-payment never suspends access automatically.
--
-- Invoices are financial records: no foreign key to organization, so they
-- survive a governed organization purge (the offboarding code retains them),
-- and they can never be deleted. Amounts are integer minor units (paisa).

CREATE TABLE IF NOT EXISTS platform_invoice_counters (
  invoice_year integer PRIMARY KEY CHECK (invoice_year BETWEEN 2000 AND 9999),
  last_number integer NOT NULL CHECK (last_number >= 0)
);

CREATE TABLE IF NOT EXISTS organization_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id text NOT NULL,
  organization_name text NOT NULL CHECK (char_length(trim(organization_name)) BETWEEN 1 AND 200),
  invoice_number text UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','paid','void')),
  currency text NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),
  period_start date NOT NULL,
  period_end date NOT NULL,
  due_date date NOT NULL,
  line_items jsonb NOT NULL CHECK (jsonb_typeof(line_items) = 'array' AND jsonb_array_length(line_items) BETWEEN 1 AND 50),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor > 0 AND total_minor = subtotal_minor + tax_minor),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 1000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  issued_at timestamptz,
  issued_by text,
  paid_on date,
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('bank_transfer','cheque','cash','online','other')),
  payment_reference text CHECK (payment_reference IS NULL OR char_length(payment_reference) <= 120),
  payment_recorded_by text,
  payment_recorded_at timestamptz,
  voided_at timestamptz,
  voided_by text,
  void_reason text,
  CHECK (period_end >= period_start),
  CHECK (status = 'draft' OR (invoice_number IS NOT NULL AND issued_at IS NOT NULL) OR (status = 'void' AND issued_at IS NULL)),
  CHECK (status <> 'paid' OR (paid_on IS NOT NULL AND payment_method IS NOT NULL AND payment_recorded_by IS NOT NULL)),
  CHECK (status <> 'void' OR (voided_at IS NOT NULL AND char_length(trim(coalesce(void_reason, ''))) BETWEEN 10 AND 500))
);
CREATE INDEX IF NOT EXISTS organization_invoices_org_idx ON organization_invoices (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS organization_invoices_open_idx ON organization_invoices (due_date) WHERE status = 'issued';

CREATE TABLE IF NOT EXISTS organization_invoice_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id uuid NOT NULL REFERENCES organization_invoices(id),
  organization_id text NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('CREATE','UPDATE_DRAFT','ISSUE','RECORD_PAYMENT','VOID')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organization_invoice_events_idx ON organization_invoice_events (invoice_id, occurred_at);

-- Allowed changes: a draft may be edited, issued or voided; an issued invoice
-- may only become paid or void; paid and void invoices never change. The
-- billed content of a non-draft invoice is frozen. Nothing is ever deleted.
CREATE OR REPLACE FUNCTION guard_organization_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoices are financial records and cannot be deleted; void them instead.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status IN ('paid','void') THEN
    RAISE EXCEPTION 'A % invoice cannot be changed.', OLD.status USING ERRCODE = '42501';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'An invoice cannot move to another organization.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft','issued','void') THEN
      RAISE EXCEPTION 'A draft can only be edited, issued or voided.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- OLD.status = 'issued': the billed content is frozen first, then the transition is checked.
  IF (NEW.invoice_number, NEW.organization_name, NEW.currency, NEW.period_start, NEW.period_end, NEW.due_date, NEW.line_items,
      NEW.subtotal_minor, NEW.tax_rate_bp, NEW.tax_minor, NEW.total_minor, NEW.notes, NEW.issued_at, NEW.issued_by)
     IS DISTINCT FROM
     (OLD.invoice_number, OLD.organization_name, OLD.currency, OLD.period_start, OLD.period_end, OLD.due_date, OLD.line_items,
      OLD.subtotal_minor, OLD.tax_rate_bp, OLD.tax_minor, OLD.total_minor, OLD.notes, OLD.issued_at, OLD.issued_by) THEN
    RAISE EXCEPTION 'An issued invoice cannot be edited; void it and create a new one.' USING ERRCODE = '42501';
  END IF;
  IF NEW.status NOT IN ('paid','void') THEN
    RAISE EXCEPTION 'An issued invoice can only be marked paid or voided.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organization_invoice_guard ON organization_invoices;
CREATE TRIGGER organization_invoice_guard BEFORE UPDATE OR DELETE ON organization_invoices
  FOR EACH ROW EXECUTE FUNCTION guard_organization_invoice();

CREATE OR REPLACE FUNCTION reject_invoice_event_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Invoice history cannot be changed.' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS organization_invoice_events_append_only ON organization_invoice_events;
CREATE TRIGGER organization_invoice_events_append_only BEFORE UPDATE OR DELETE ON organization_invoice_events
  FOR EACH ROW EXECUTE FUNCTION reject_invoice_event_change();

-- Tenant scope: university users may only READ their own rows. Writes happen
-- through the platform (control) connection used by super-admin routes.
DO $$
DECLARE
  item text;
  reader text;
BEGIN
  FOREACH item IN ARRAY ARRAY['organization_invoices','organization_invoice_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', item);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', item);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scope_guard ON %I', item);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scoped_access ON %I', item);
    EXECUTE format('CREATE POLICY iridai_scope_guard ON %I AS RESTRICTIVE FOR ALL USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text))', item);
    EXECUTE format('CREATE POLICY iridai_scoped_access ON %I FOR SELECT USING (iridai_tenant_matches(organization_id::text))', item);
    FOR reader IN
      SELECT DISTINCT pg_get_userbyid(acl.grantee)
        FROM pg_class AS source, aclexplode(source.relacl) AS acl
       WHERE source.oid = 'organization_entitlements'::regclass
         AND acl.privilege_type = 'SELECT'
         AND acl.grantee <> 0
         AND acl.grantee <> source.relowner
    LOOP
      EXECUTE format('GRANT SELECT ON %I TO %I', item, reader);
    END LOOP;
  END LOOP;
END
$$;
