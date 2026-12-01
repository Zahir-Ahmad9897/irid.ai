import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { attendanceDatabase, seedAttendance } from './helpers/attendance-db.js';
import { subscriptionLimitMessage, subscriptionLimitProblem } from '../src/subscription-limits.js';

async function fixture(t) {
  const db = await attendanceDatabase();
  t.after(() => db.pg.close());
  const ids = await seedAttendance(db.query, { students: 1 });
  return { ...db, ids };
}
const setLimits = (query, org, limits) => query(
  `INSERT INTO organization_entitlements(organization_id,module_key,status,limits,changed_by_user_id) VALUES($1,'security','active',$2::jsonb,'teacher-user')
   ON CONFLICT (organization_id,module_key) DO UPDATE SET limits=EXCLUDED.limits,status='active'`, [org, JSON.stringify(limits)]);
const addMember = (query, org, n) => query(`INSERT INTO member(id,"userId","organizationId",role) VALUES($1,$1,$2,'teacher')`, [`m-${n}`, org]);
const addCourse = (query, ids, code) => query(
  `INSERT INTO courses(id,organization_id,department_id,code,title,credit_hours) VALUES(gen_random_uuid(),$1,$2,$3,'T',3) RETURNING id`, [ids.org, ids.department, code]);

test('FR-SAAS-LIMITS-001: no configured limit means unlimited', async (t) => {
  const { query, ids } = await fixture(t);
  for (let i = 0; i < 5; i += 1) await addMember(query, ids.org, i);
  assert.equal(await subscriptionLimitProblem({ query }, ids.org, 'maxUsers'), null);
  assert.equal(await subscriptionLimitProblem({ query }, ids.org, 'maxCourses'), null);
});

test('FR-SAAS-LIMITS-001: maxUsers is checked up front and enforced by the database trigger', async (t) => {
  const { query, ids } = await fixture(t);
  await setLimits(query, ids.org, { maxUsers: 2 });
  await addMember(query, ids.org, 1);
  assert.equal(await subscriptionLimitProblem({ query }, ids.org, 'maxUsers'), null);
  await addMember(query, ids.org, 2);
  assert.match(await subscriptionLimitProblem({ query }, ids.org, 'maxUsers'), /allows 2 users/);
  await assert.rejects(addMember(query, ids.org, 3), (cause) => {
    assert.match(subscriptionLimitMessage(cause), /allows 2 users, and that limit has been reached/);
    return true;
  });
  await query(`INSERT INTO organization(id,name) VALUES('org-b','B')`);
  await addMember(query, 'org-b', 'b1');
});

test('FR-SAAS-LIMITS-001: maxCourses counts active courses; archiving frees a slot, restoring re-checks', async (t) => {
  const { query, ids } = await fixture(t);
  const existing = (await query('SELECT COUNT(*)::int n FROM courses WHERE organization_id=$1 AND archived_at IS NULL', [ids.org])).rows[0].n;
  await setLimits(query, ids.org, { maxCourses: existing + 1 });
  const added = (await addCourse(query, ids, 'NEW1')).rows[0].id;
  assert.match(await subscriptionLimitProblem({ query }, ids.org, 'maxCourses'), /active courses/);
  await assert.rejects(addCourse(query, ids, 'NEW2'), /SUBSCRIPTION_LIMIT maxCourses/);
  await query('UPDATE courses SET archived_at=now() WHERE id=$1', [added]);
  const second = (await addCourse(query, ids, 'NEW2')).rows[0].id;
  assert.ok(second);
  await assert.rejects(query('UPDATE courses SET archived_at=NULL WHERE id=$1', [added]), /SUBSCRIPTION_LIMIT maxCourses/);
  await query('UPDATE courses SET title=$2 WHERE id=$1', [second, 'Renamed']);
});

test('FR-SAAS-LIMITS-001: expired or suspended entitlements do not apply their limits', async (t) => {
  const { query, ids } = await fixture(t);
  await setLimits(query, ids.org, { maxUsers: 1 });
  await query(`UPDATE organization_entitlements SET status='suspended' WHERE organization_id=$1`, [ids.org]);
  await addMember(query, ids.org, 1);
  await addMember(query, ids.org, 2);
});

test('FR-SAAS-LIMITS-001: every account-creating management route checks seats before creating the user', async () => {
  const source = await readFile(new URL('../src/management.js', import.meta.url), 'utf8');
  const creates = source.split('auth.api.createUser(').length - 1;
  const checks = source.split("'maxUsers')").length - 1;
  assert.equal(creates, 6, 'update this test when a new account-creating route is added');
  assert.equal(checks, 5, 'only the new-organization route (no entitlements yet) skips the seat check');
  assert.match(source, /subscriptionLimitProblem\(db, org, 'maxCourses'\)/);
  assert.equal(subscriptionLimitMessage(new Error('unrelated')), null);
});
