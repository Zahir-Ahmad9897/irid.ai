-- Defense in depth for audit readers. The security-barrier predicate is applied
-- inside PostgreSQL even if a future application query forgets its tenant WHERE.
CREATE OR REPLACE VIEW tenant_audit_events_scoped
WITH (security_barrier = true)
AS
SELECT id, organization_id, department_id, actor_user_id, action, target_type,
       target_id, before_values, after_values, reason, occurred_at
  FROM tenant_audit_events
 WHERE iridai_tenant_matches(organization_id);

CREATE OR REPLACE VIEW legacy_audit_logs_scoped
WITH (security_barrier = true)
AS
SELECT id, timestamp, action, target, actor, organization_id, department_id, target_id
  FROM audit_logs
 WHERE organization_id IS NOT NULL
   AND iridai_tenant_matches(organization_id);

REVOKE ALL ON tenant_audit_events_scoped FROM PUBLIC;
REVOKE ALL ON legacy_audit_logs_scoped FROM PUBLIC;
GRANT SELECT ON tenant_audit_events_scoped TO CURRENT_USER;
GRANT SELECT ON legacy_audit_logs_scoped TO CURRENT_USER;

-- FORCE makes the policies apply even when the application connects as the
-- table owner. Audit producers may append scoped events, but reads require the
-- transaction-local tenant set by get_tenant_db().
ALTER TABLE tenant_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_audit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_audit_select_scope ON tenant_audit_events;
DROP POLICY IF EXISTS tenant_audit_insert_scope ON tenant_audit_events;
CREATE POLICY tenant_audit_select_scope ON tenant_audit_events
  FOR SELECT USING (iridai_tenant_matches(organization_id));
CREATE POLICY tenant_audit_insert_scope ON tenant_audit_events
  FOR INSERT WITH CHECK (organization_id IS NOT NULL);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS legacy_audit_select_scope ON audit_logs;
DROP POLICY IF EXISTS legacy_audit_insert_scope ON audit_logs;
CREATE POLICY legacy_audit_select_scope ON audit_logs
  FOR SELECT USING (organization_id IS NOT NULL AND iridai_tenant_matches(organization_id));
CREATE POLICY legacy_audit_insert_scope ON audit_logs
  FOR INSERT WITH CHECK (organization_id IS NOT NULL);
