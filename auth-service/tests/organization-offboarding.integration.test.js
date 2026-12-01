import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, insertActiveSession, seedAttendance } from './helpers/attendance-db.js';
import {
  EXPORT_FORMAT, OffboardingError, PURGE_GRACE_DAYS, deleteOrganizationVectors, deleteOrphanedUsers,
  deleteTenantRows, exportOrganization, purgeProblem, tenantTables, validateOffboardingReason,
} from '../src/organization-offboarding.js';

const DAY = 24 * 60 * 60 * 1000;

async function fixture(t) {
  const db = await attendanceDatabase();
  t.after(() => db.pg.close());
  await db.query(`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS role text`); // Better Auth admin plugin column
  const ids = await seedAttendance(db.query, { students: 3 });
  await insertActiveSession(db.query, ids);
  await db.query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-t','teacher-user',$1,'teacher'),('m-c','co-teacher-user',$1,'teacher')`, [ids.org]);
  await db.query(`INSERT INTO organization_entitlements(organization_id,module_key,status,changed_by_user_id) VALUES($1,'security','active','teacher-user')`, [ids.org]);
  await db.query(`INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id) VALUES($1,'teacher-user','TEST','test','x')`, [ids.org]);
  // A second university that must be untouched.
  const other = { org: 'org-b', department: randomUUID() };
  await db.query(`INSERT INTO organization(id,name) VALUES('org-b','B')`);
  await db.query(`INSERT INTO "user"(id,name) VALUES('b-user','B user')`);
  await db.query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-b','b-user','org-b','teacher'),('m-shared','co-teacher-user','org-b','teacher')`);
  await db.query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-b','DB','Dept B')`, [other.department]);
  await db.query(`INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number) VALUES($1,'org-b',$2,'student','Other student','B-001')`, [randomUUID(), other.department]);
  return { ...db, ids, other };
}

const rowsFor = async (query, organizationId) => {
  const counts = {};
  for (const item of await tenantTables({ query })) {
    const result = await query(`SELECT COUNT(*)::int n FROM "${item.table_name}" WHERE ${item.predicate}`, [organizationId]);
    if (result.rows[0].n) counts[item.table_name] = result.rows[0].n;
  }
  return counts;
};

test('FR-TENANT-OFFBOARD-001: purge policy needs suspension, 30 days, a later export and the exact name', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const organization = { name: 'Example University', lifecycleStatus: 'suspended', lifecycleChangedAt: new Date(now - 31 * DAY) };
  const exportedAfter = new Date(now - 1 * DAY);
  assert.equal(purgeProblem({ organization, latestExportAt: exportedAfter, confirmation: 'Example University', now }), null);
  assert.equal(purgeProblem({ organization: null, now }).status, 404);
  assert.match(purgeProblem({ organization: { ...organization, lifecycleStatus: 'active' }, now }).message, /Suspend the organization first/);
  assert.match(purgeProblem({ organization: { ...organization, lifecycleChangedAt: new Date(now - (PURGE_GRACE_DAYS - 1) * DAY) }, latestExportAt: now, confirmation: 'Example University', now }).message, /can be deleted from/);
  assert.match(purgeProblem({ organization, latestExportAt: null, confirmation: 'Example University', now }).message, /Export the organization data/);
  assert.match(purgeProblem({ organization, latestExportAt: new Date(now - 40 * DAY), confirmation: 'Example University', now }).message, /after its suspension/);
  assert.equal(purgeProblem({ organization, latestExportAt: exportedAfter, confirmation: 'example university', now }).status, 400);
  assert.throws(() => validateOffboardingReason({ reason: 'short' }), OffboardingError);
  assert.equal(validateOffboardingReason({ reason: '  Contract ended in 2026  ' }), 'Contract ended in 2026');
});

test('FR-TENANT-OFFBOARD-001: export is valid JSON for one university only and contains no secrets', async (t) => {
  const { client, ids } = await fixture(t);
  await client.query(`ALTER TABLE people ADD COLUMN IF NOT EXISTS face_embedding text`);
  await client.query(`UPDATE people SET face_embedding='SECRET-VECTOR'`);
  let text = '';
  const counts = await exportOrganization(client, ids.org, (chunk) => { text += chunk; }, { now: new Date('2026-12-01T00:00:00Z') });
  const document = JSON.parse(text);
  assert.equal(document.format, EXPORT_FORMAT);
  assert.equal(document.organization.id, ids.org);
  assert.equal(document.users.length, 2);
  assert.equal(document.tables.people.length, 5, 'two faculty + three students');
  assert.equal(document.tables.attendance_records.length, 3);
  assert.deepEqual(document.rowCounts, counts);
  assert.doesNotMatch(text, /SECRET-VECTOR/, 'embedding-like columns are never exported');
  assert.doesNotMatch(text, /Other student|org-b/, 'another university must never appear');
  assert.equal(document.tables.member, undefined, 'members are exported once, as users');
});

test('FR-TENANT-OFFBOARD-001: deletion removes every row of one university, keeps the other and the platform audit', async (t) => {
  const { client, query, ids, other } = await fixture(t);
  await query(`INSERT INTO platform_organization_lifecycle_audit(organization_id,organization_name,actor_user_id,action,new_status,reason,details)
    VALUES($1,'A','super','EXPORT_ORGANIZATION','suspended','Export before deletion',$2::jsonb)`, [ids.org, '{}']);
  const otherBefore = await rowsFor(query, other.org);
  assert.ok(Object.keys(await rowsFor(query, ids.org)).length >= 10, 'fixture must cover many tenant tables');

  await assert.rejects(query('DELETE FROM organization WHERE id=$1', [ids.org]), /Permanent organization deletion is disabled/);

  await client.query('BEGIN');
  const deleted = await deleteTenantRows(client, ids.org);
  const usersDeleted = await deleteOrphanedUsers(client, ['teacher-user', 'co-teacher-user']);
  await client.query('COMMIT');

  assert.ok(deleted.attendance_records === 3 || deleted.class_sessions >= 1, 'attendance data was part of the deletion');
  assert.deepEqual(await rowsFor(query, ids.org), {}, 'no tenant row may remain');
  assert.equal((await query('SELECT 1 FROM organization WHERE id=$1', [ids.org])).rows.length, 0);
  assert.deepEqual(await rowsFor(query, other.org), otherBefore, 'the other university is untouched');
  assert.equal((await query(`SELECT COUNT(*)::int n FROM platform_organization_lifecycle_audit WHERE organization_id=$1`, [ids.org])).rows[0].n, 1, 'proof of export survives');
  assert.equal(usersDeleted, 1, 'only the account with no other membership is removed');
  assert.deepEqual((await query(`SELECT id FROM "user" WHERE id IN ('teacher-user','co-teacher-user') ORDER BY id`)).rows.map((row) => row.id), ['co-teacher-user']);
});

test('FR-TENANT-OFFBOARD-001: a failed deletion rolls back completely', async (t) => {
  const { client, query, ids } = await fixture(t);
  const before = await rowsFor(query, ids.org);
  await client.query('BEGIN');
  await deleteTenantRows(client, ids.org);
  await client.query('ROLLBACK');
  assert.deepEqual(await rowsFor(query, ids.org), before);
  assert.equal((await query('SELECT 1 FROM organization WHERE id=$1', [ids.org])).rows.length, 1);
});

test('FR-TENANT-OFFBOARD-001: face vectors are deleted and verified first; any face-database problem stops everything', async () => {
  const calls = [];
  let stored = 4;
  const qdrant = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), apiKey: init.headers['api-key'] });
    if (url.includes('/points/delete')) { stored = 0; return { ok: true, status: 200, json: async () => ({ status: 'ok' }) }; }
    return { ok: true, status: 200, json: async () => ({ result: { count: stored } }) };
  };
  const environment = { QDRANT_URL: 'http://qdrant:6333/', QDRANT_COLLECTION: 'faces', QDRANT_API_KEY: 'k' };
  assert.equal(await deleteOrganizationVectors('org-a', { environment, fetchImpl: qdrant }), 4);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].url, 'http://qdrant:6333/collections/faces/points/delete?wait=true');
  assert.deepEqual(calls[1].body.filter, { must: [{ key: 'organization_id', match: { value: 'org-a' } }] });
  assert.equal(calls[1].apiKey, 'k');

  await assert.rejects(deleteOrganizationVectors('org-a', { environment: {} }), (cause) => cause.status === 503);
  const missing = async () => ({ ok: false, status: 404, json: async () => ({}) });
  assert.equal(await deleteOrganizationVectors('org-a', { environment, fetchImpl: missing }), 0, 'no collection means no stored faces');
  const refuses = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(deleteOrganizationVectors('org-a', { environment, fetchImpl: refuses }), /refused the deletion/);
  const stuck = async () => ({ ok: true, status: 200, json: async () => ({ result: { count: 2 } }) });
  await assert.rejects(deleteOrganizationVectors('org-a', { environment, fetchImpl: stuck }), /could not be deleted/);
  const down = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(deleteOrganizationVectors('org-a', { environment, fetchImpl: down }), /could not be reached/);
});

test('FR-TENANT-OFFBOARD-001: routes are super-admin only, record the export and check the policy under a lock', async () => {
  const source = await readFile(new URL('../src/management.js', import.meta.url), 'utf8');
  for (const route of ['/export', '/purge']) {
    const start = source.indexOf(`router.post('/organizations/:organizationId${route}'`);
    assert.ok(start > 0, `${route} route exists`);
    assert.match(source.slice(start, start + 300), /role !== 'super_admin'\) return error\(response, 403/);
  }
  assert.match(source, /'EXPORT_ORGANIZATION', lifecycle_status/);
  assert.match(source, /deleteOrganizationVectors\(organizationId\);\s*const client/, 'faces are deleted before the database transaction');
  assert.match(source, /state\(client, 'FOR UPDATE'\)/);
  assert.match(source, /'PURGE_ORGANIZATION','suspended','deleted'/);
});
