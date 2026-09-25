// Explicit local provisioning command. Uses the unified launcher's env order.
import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../../backend/.env', import.meta.url)), quiet: true });
dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const { db } = await import('../src/db.js');
const organizationId = process.argv[2];
const apply = process.argv[3] === '--apply';
try {
  if (!organizationId) throw new Error('Pass the verified UET Mardan organization ID; add --apply to create.');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const org = await client.query('SELECT id,name FROM organization WHERE id=$1 FOR UPDATE', [organizationId]);
    if (org.rows[0]?.name !== 'UET Mardan') throw new Error('Organization identity does not match UET Mardan.');
    const existing = await client.query(`SELECT id,code,name,archived_at FROM departments
      WHERE organization_id=$1 AND (code='AI' OR lower(name)=lower($2))`, [organizationId, 'Artificial Intelligence']);
    if (existing.rowCount && (existing.rowCount !== 1 || existing.rows[0].archived_at || existing.rows[0].code !== 'AI')) {
      throw new Error('Conflicting or archived department requires manual review.');
    }
    let department = existing.rows[0];
    if (!department && apply) {
      department = (await client.query(`INSERT INTO departments(id,organization_id,code,name)
        VALUES($1,$2,'AI',$3) RETURNING id,code,name`, [randomUUID(), organizationId, 'Artificial Intelligence'])).rows[0];
    }
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    console.log(JSON.stringify({ applied: apply, created: apply && !existing.rowCount,
      department: department || { code: 'AI', name: 'Artificial Intelligence' } }));
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
} catch (error) {
  console.error(error.code ? `Database operation failed (${error.code}).` : error.message);
  process.exitCode = 1;
} finally { await db.end(); }
