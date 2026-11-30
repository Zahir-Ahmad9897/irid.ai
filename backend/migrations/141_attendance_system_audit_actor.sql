-- Automatic class expiry is performed by the system, not by the teacher who
-- started the class (INV-AUDIT-001). Such events carry no human actor and must
-- say so explicitly in after_values; every other event still needs an actor.
ALTER TABLE tenant_audit_events ALTER COLUMN actor_user_id DROP NOT NULL;

ALTER TABLE tenant_audit_events DROP CONSTRAINT IF EXISTS tenant_audit_events_system_actor_check;
ALTER TABLE tenant_audit_events ADD CONSTRAINT tenant_audit_events_system_actor_check
  CHECK (actor_user_id IS NOT NULL OR COALESCE(after_values->>'system', '') = 'true');
