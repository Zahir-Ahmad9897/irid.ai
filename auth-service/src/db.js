import 'dotenv/config';
import pg from 'pg';
import { scopedDatabase } from './database-scope.js';
import { isProductionRuntime } from './runtime-config.js';

const { Pool } = pg;

export const runtimeDb = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_SIZE || 10),
  connectionTimeoutMillis: 3000,
});

export const controlDb = process.env.CONTROL_DATABASE_URL
  ? new Pool({ connectionString: process.env.CONTROL_DATABASE_URL, max: 3, connectionTimeoutMillis: 3000 })
  : runtimeDb;

// pg emits 'error' on the pool when an idle connection drops (database
// restart, crash recovery, network reset). With no listener Node treats it as
// fatal and the whole auth service exits. The pool has already discarded the
// broken client and opens a new one on next use, so log and carry on.
export function keepPoolAlive(pool, name) {
  if (pool.listenerCount('error') === 0) {
    pool.on('error', (cause) => console.error('database_idle_connection_lost', { pool: name, code: cause?.code }));
  }
  return pool;
}
keepPoolAlive(runtimeDb, 'runtime');
if (controlDb !== runtimeDb) keepPoolAlive(controlDb, 'control');

export const db = scopedDatabase(runtimeDb, controlDb);

export async function assertRuntimeDatabaseRole({ checkMigrations = true } = {}) {
  if (!isProductionRuntime()) return;
  if (!process.env.CONTROL_DATABASE_URL) throw new Error('Production requires a separate control database credential.');
  const result = await runtimeDb.query(`SELECT rolsuper,rolbypassrls,
    EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace
      AND pg_has_role(current_user,relowner,'MEMBER')) AS owns_tables,
    EXISTS(SELECT 1 FROM pg_roles privileged WHERE (privileged.rolsuper OR privileged.rolbypassrls)
      AND pg_has_role(current_user,privileged.oid,'MEMBER')) AS privileged_membership,
    has_schema_privilege(current_user,'public','CREATE') AS can_create_in_schema,
    EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database()
      AND pg_has_role(current_user,d.datdba,'MEMBER')) AS owns_database
    FROM pg_roles WHERE rolname=current_user`);
  const role = result.rows[0];
  if (!role || role.rolsuper || role.rolbypassrls || role.owns_tables || role.privileged_membership || role.can_create_in_schema || role.owns_database) {
    throw new Error('Operational database role must be non-owner, non-superuser and NOBYPASSRLS.');
  }
  if (checkMigrations) {
    const coverage = await runtimeDb.query(`SELECT EXISTS(
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND (a.attname IN ('organization_id','organizationId') OR (c.relname='organization' AND a.attname='id'))
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
        OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='iridai_scope_guard'))
    ) OR to_regclass('public.auth_rate_limit_counters') IS NULL AS incomplete`);
    if (coverage.rows[0]?.incomplete) throw new Error('Tenant isolation migrations are incomplete.');
  }
  const control = await controlDb.query('SELECT rolsuper OR rolbypassrls AS allowed FROM pg_roles WHERE rolname=current_user');
  if (!control.rows[0]?.allowed) throw new Error('Control database role must have explicit RLS bypass for authentication and maintenance.');
}

function requireTenantId(organizationId) {
  if (typeof organizationId !== 'string' || !organizationId.trim()) {
    throw new Error('A non-empty organization ID is required for tenant database work.');
  }
  return organizationId.trim();
}

export async function withTenantTransaction(organizationId, work) {
  const tenantId = requireTenantId(organizationId);
  if (typeof work !== 'function') throw new Error('Tenant transaction work must be a function.');
  const client = await db.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('iridai.tenant_id', $1, true)", [tenantId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (cause) {
    try { await client.query('ROLLBACK'); }
    catch { discard = true; }
    throw cause;
  } finally {
    client.release(discard || undefined);
  }
}
