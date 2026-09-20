import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

export const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_SIZE || 10),
});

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
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('iridai.tenant_id', $1, true)", [tenantId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (cause) {
    await client.query('ROLLBACK');
    throw cause;
  } finally {
    client.release();
  }
}
