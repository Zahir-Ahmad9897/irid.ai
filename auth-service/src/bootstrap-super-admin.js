import 'dotenv/config';
import { auth } from './auth.js';
import { db } from './db.js';

const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SUPER_ADMIN_PASSWORD;
const name = process.env.SUPER_ADMIN_NAME?.trim() || 'Platform Owner';
if (!email) throw new Error('SUPER_ADMIN_EMAIL is required.');
if (!password || password.length < 12) throw new Error('SUPER_ADMIN_PASSWORD must contain at least 12 characters.');

const client = await db.connect();
try {
  await client.query('BEGIN');
  const existing = await client.query(`SELECT id, email, role FROM "user" WHERE role = 'super_admin' FOR UPDATE`);
  let target = await client.query(`SELECT id, email, role FROM "user" WHERE lower(email) = $1 FOR UPDATE`, [email]);
  if (existing.rowCount > 0 && (target.rowCount !== 1 || !existing.rows.some((user) => user.id === target.rows[0].id))) {
    throw new Error('A different super-admin already exists. Refusing to grant a second platform-owner role.');
  }
  if (target.rowCount === 0) {
    await client.query('ROLLBACK');
    const created = await auth.api.createUser({ body: { email, password, name, role: 'super_admin' } });
    await client.query('BEGIN');
    target = await client.query(`SELECT id, email, role FROM "user" WHERE id = $1 FOR UPDATE`, [created.user.id]);
  }
  await client.query(`UPDATE "user" SET role = 'super_admin', "updatedAt" = NOW() WHERE id = $1`, [target.rows[0].id]);
  await client.query(`DELETE FROM session WHERE "userId" = $1`, [target.rows[0].id]);
  await client.query('COMMIT');
  console.log(`Super-admin bootstrap completed for ${email}. Existing sessions were revoked.`);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await db.end();
}
