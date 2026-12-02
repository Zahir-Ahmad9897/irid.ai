// FR-TENANT-OFFBOARD-001: governed export and permanent deletion of a university.
//
// Policy (product owner, 2026-12-01):
// - Export is available to a super admin at any time and is recorded.
// - Permanent deletion requires: super admin; the organization has been
//   suspended for at least PURGE_GRACE_DAYS; an export recorded after the
//   suspension; the exact organization name typed as confirmation; a reason.
// - Face vectors are deleted from Qdrant first. If that fails, nothing in
//   PostgreSQL is deleted. The PostgreSQL deletion runs in one transaction, so
//   it either removes every tenant row or none.
// - The platform lifecycle audit (no foreign key to organization) keeps the
//   proof of export and deletion after the organization is gone.
//
// Exports never contain face embeddings, passwords, session tokens, secrets or
// camera credentials (EXCLUDED_COLUMN).

export const PURGE_GRACE_DAYS = 30;
export const EXPORT_FORMAT = 'ssms-organization-export';
export const EXPORT_VERSION = 1;
const EXPORT_BATCH = 5000;
const EXCLUDED_COLUMN = /password|secret|token|credential|embedding|private_?key|key_hash|signature|encrypted|ciphertext|nonce/i;
// Kept after deletion (still exported): proof that the export and the purge
// happened, and invoices, which are financial records (FR-BILLING-INVOICE-001).
export const RETAINED_TABLES = new Set(['platform_organization_lifecycle_audit', 'organization_invoices', 'organization_invoice_events']);
const DAY_MS = 24 * 60 * 60 * 1000;

export class OffboardingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function validateOffboardingReason(body) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 10 || reason.length > 500) throw new OffboardingError(400, 'A reason between 10 and 500 characters is required.');
  return reason;
}

/**
 * Pure policy check for permanent deletion. `organization` has name,
 * lifecycleStatus and lifecycleChangedAt; `latestExportAt` is the newest
 * recorded export (or null).
 */
export function purgeProblem({ organization, latestExportAt, confirmation, now = new Date(), graceDays = PURGE_GRACE_DAYS }) {
  if (!organization) return { status: 404, message: 'Organization not found.' };
  if (organization.lifecycleStatus !== 'suspended') {
    return { status: 409, message: 'Suspend the organization first. Its data can be deleted 30 days after suspension.' };
  }
  const suspendedAt = new Date(organization.lifecycleChangedAt);
  const eligibleAt = new Date(suspendedAt.getTime() + graceDays * DAY_MS);
  if (now < eligibleAt) {
    return { status: 409, message: `The organization was suspended on ${suspendedAt.toISOString().slice(0, 10)}. Its data can be deleted from ${eligibleAt.toISOString().slice(0, 10)}.` };
  }
  if (!latestExportAt || new Date(latestExportAt) < suspendedAt) {
    return { status: 409, message: 'Export the organization data after its suspension before deleting it.' };
  }
  if (typeof confirmation !== 'string' || confirmation.trim() !== organization.name) {
    return { status: 400, message: 'Type the exact organization name to confirm permanent deletion.' };
  }
  return null;
}

/**
 * Every public base table holding university data, with a SQL predicate (using
 * $1 = organization id) that selects that university's rows:
 * - tables with an organization_id/organizationId column, and
 * - their foreign-key descendants without one (e.g. attendance_records via
 *   class_sessions), resolved the same way migration 134 scopes row-level
 *   security. Retained tables are excluded unless includeRetained is set
 *   (the export includes them; deletion keeps them).
 */
export async function tenantTables(client, { includeRetained = false } = {}) {
  const direct = (await client.query(`
    SELECT c.relname AS table_name, a.attname AS tenant_column
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
       AND a.attname IN ('organization_id','organizationId')
     ORDER BY c.relname`)).rows;
  const links = (await client.query(`
    SELECT c.relname AS child, ca.attname AS child_key, p.relname AS parent, pa.attname AS parent_key
      FROM pg_constraint fk
      JOIN pg_class c ON c.oid = fk.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_class p ON p.oid = fk.confrelid
      JOIN pg_attribute ca ON ca.attrelid = c.oid AND ca.attnum = fk.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = p.oid AND pa.attnum = fk.confkey[1]
     WHERE fk.contype = 'f' AND n.nspname = 'public' AND array_length(fk.conkey, 1) = 1
     ORDER BY c.relname, fk.oid`)).rows;
  const scoped = new Map();
  scoped.set('organization', { table_name: 'organization', predicate: '"id"::text=$1' });
  for (const row of direct) {
    if (scoped.has(row.table_name)) continue;
    scoped.set(row.table_name, { table_name: row.table_name, tenant_column: row.tenant_column, predicate: `${quote(row.tenant_column)}::text=$1` });
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const link of links) {
      if (scoped.has(link.child) || !scoped.has(link.parent)) continue;
      const parent = scoped.get(link.parent);
      scoped.set(link.child, {
        table_name: link.child,
        predicate: `${quote(link.child_key)} IN (SELECT ${quote(link.parent_key)} FROM ${quote(link.parent)} WHERE ${parent.predicate})`,
      });
      changed = true;
    }
  }
  scoped.delete('organization');
  return [...scoped.values()].filter((row) => includeRetained || !RETAINED_TABLES.has(row.table_name)).sort((a, b) => a.table_name.localeCompare(b.table_name));
}

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

async function exportableColumns(client, table) {
  const result = await client.query(`
    SELECT a.attname AS name FROM pg_attribute a
     WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`, [`public.${quote(table)}`]);
  return result.rows.map((row) => row.name).filter((name) => !EXCLUDED_COLUMN.test(name));
}

async function setTenantScope(client, organizationId) {
  await client.query("SELECT set_config('iridai.tenant_id', $1, true)", [organizationId]);
}

/**
 * Streams the export as JSON through `write(chunk)` from one consistent
 * snapshot. Returns per-table row counts.
 */
export async function exportOrganization(client, organizationId, write, { now = new Date() } = {}) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await setTenantScope(client, organizationId);
    const organization = (await client.query(
      `SELECT id, name, slug, "createdAt", lifecycle_status AS "lifecycleStatus", lifecycle_changed_at AS "lifecycleChangedAt" FROM organization WHERE id=$1`,
      [organizationId],
    )).rows[0];
    if (!organization) throw new OffboardingError(404, 'Organization not found.');
    const users = (await client.query(
      `SELECT u.id, u.name, u.email, m.role, m."createdAt" AS "memberSince"
         FROM member m JOIN "user" u ON u.id = m."userId"
        WHERE m."organizationId" = $1 ORDER BY u.email`,
      [organizationId],
    )).rows;
    const counts = { users: users.length };
    await write(`{"format":${JSON.stringify(EXPORT_FORMAT)},"version":${EXPORT_VERSION},"exportedAt":${JSON.stringify(now.toISOString())},`);
    await write(`"notes":${JSON.stringify('Face embeddings, passwords, session tokens, secrets and camera credentials are never exported. Face images are not stored by the service.')},`);
    await write(`"organization":${JSON.stringify(organization)},"users":${JSON.stringify(users)},"tables":{`);
    let firstTable = true;
    for (const { table_name: table, predicate } of await tenantTables(client, { includeRetained: true })) {
      if (table === 'member') continue; // exported above as users with their roles
      const columns = await exportableColumns(client, table);
      if (!columns.length) continue;
      await write(`${firstTable ? '' : ','}${JSON.stringify(table)}:[`);
      firstTable = false;
      let offset = 0;
      let count = 0;
      for (;;) {
        const rows = (await client.query(
          `SELECT ${columns.map(quote).join(',')} FROM ${quote(table)} WHERE ${predicate} ORDER BY 1 LIMIT ${EXPORT_BATCH} OFFSET ${offset}`,
          [organizationId],
        )).rows;
        if (rows.length) await write(`${count ? ',' : ''}${rows.map((row) => JSON.stringify(row)).join(',')}`);
        count += rows.length;
        offset += rows.length;
        if (rows.length < EXPORT_BATCH) break;
      }
      counts[table] = count;
      await write(']');
    }
    await write(`},"rowCounts":${JSON.stringify(counts)}}`);
    await client.query('COMMIT');
    return counts;
  } catch (cause) {
    await client.query('ROLLBACK').catch(() => {});
    throw cause;
  }
}

/**
 * Deletes every tenant row inside the caller's open transaction. Tables are
 * linked by RESTRICT foreign keys in no single safe order, so each pass tries
 * the remaining tables under a savepoint and retries the ones still blocked
 * by other rows. Fails if a pass makes no progress.
 */
export async function deleteTenantRows(client, organizationId) {
  await setTenantScope(client, organizationId);
  await client.query("SELECT set_config('iridai.allow_organization_purge', 'true', true)");
  const tables = await tenantTables(client);
  // Descendant predicates go through their parents, so check them before the
  // parents are gone: only direct tables can be re-checked after deletion.
  const remainingCheck = tables.filter((row) => row.tenant_column);
  let remaining = tables;
  const deleted = {};
  while (remaining.length) {
    const blocked = [];
    let lastError = null;
    for (const item of remaining) {
      await client.query('SAVEPOINT offboard_table');
      try {
        const result = await client.query(`DELETE FROM ${quote(item.table_name)} WHERE ${item.predicate}`, [organizationId]);
        await client.query('RELEASE SAVEPOINT offboard_table');
        deleted[item.table_name] = (deleted[item.table_name] || 0) + (result.rowCount ?? result.affectedRows ?? 0);
      } catch (cause) {
        await client.query('ROLLBACK TO SAVEPOINT offboard_table');
        blocked.push(item);
        lastError = cause;
      }
    }
    if (blocked.length === remaining.length) {
      throw new OffboardingError(409, `Organization data could not be deleted (${blocked.map((item) => item.table_name).join(', ')}): ${lastError?.message || 'blocked'}.`);
    }
    remaining = blocked;
  }
  const organization = await client.query('DELETE FROM organization WHERE id=$1', [organizationId]);
  if ((organization.rowCount ?? organization.affectedRows ?? 0) !== 1) throw new OffboardingError(404, 'Organization not found.');
  for (const item of remainingCheck) {
    const left = await client.query(`SELECT 1 FROM ${quote(item.table_name)} WHERE ${item.predicate} LIMIT 1`, [organizationId]);
    if (left.rows.length) throw new OffboardingError(409, `Organization data remained in ${item.table_name}; nothing was deleted.`);
  }
  return deleted;
}

/**
 * Removes login accounts whose only membership was the deleted organization.
 * Super admins and accounts that other records still reference are kept; a
 * kept account cannot sign in because it has no membership.
 */
export async function deleteOrphanedUsers(client, userIds) {
  let removed = 0;
  for (const userId of userIds) {
    await client.query('SAVEPOINT offboard_user');
    try {
      const result = await client.query(
        `DELETE FROM "user" u WHERE u.id=$1 AND COALESCE(u.role,'user')<>'super_admin'
           AND NOT EXISTS (SELECT 1 FROM member m WHERE m."userId"=u.id)`,
        [userId],
      );
      await client.query('RELEASE SAVEPOINT offboard_user');
      removed += result.rowCount ?? result.affectedRows ?? 0;
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT offboard_user');
    }
  }
  return removed;
}

/**
 * Deletes the organization's face vectors from Qdrant and confirms none are
 * left. Missing configuration fails closed: deletion must not report success
 * while biometric data may remain.
 */
export async function deleteOrganizationVectors(organizationId, { environment = process.env, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const base = String(environment.QDRANT_URL || '').replace(/\/+$/, '');
  if (!base) throw new OffboardingError(503, 'The face database is not configured, so stored faces cannot be deleted. Nothing was deleted.');
  const collection = encodeURIComponent(environment.QDRANT_COLLECTION || 'iridai_arcface_v1');
  const headers = { 'content-type': 'application/json', ...(environment.QDRANT_API_KEY ? { 'api-key': environment.QDRANT_API_KEY } : {}) };
  const filter = { must: [{ key: 'organization_id', match: { value: organizationId } }] };
  const call = async (path, body) => {
    const response = await fetchImpl(`${base}/collections/${collection}${path}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 404) return null; // collection never created: no vectors stored
    if (!response.ok) throw new OffboardingError(503, `The face database refused the deletion (HTTP ${response.status}). Nothing was deleted.`);
    return response.json();
  };
  try {
    const before = await call('/points/count', { filter, exact: true });
    if (before === null) return 0;
    await call('/points/delete?wait=true', { filter });
    const after = await call('/points/count', { filter, exact: true });
    if (after?.result?.count) throw new OffboardingError(503, 'Some stored faces could not be deleted. Nothing else was deleted.');
    return before?.result?.count || 0;
  } catch (cause) {
    if (cause instanceof OffboardingError) throw cause;
    throw new OffboardingError(503, 'The face database could not be reached. Nothing was deleted.');
  }
}
