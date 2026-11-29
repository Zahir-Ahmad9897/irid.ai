import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance } from './helpers/attendance-db.js';
import { scopedDatabase } from '../src/database-scope.js';
import { requestErrorHandler } from '../src/safe-router.js';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@127.0.0.1:1/unused';
process.env.BETTER_AUTH_SECRET ||= 'synthetic-test-secret-at-least-32-characters';
process.env.BETTER_AUTH_URL ||= 'http://127.0.0.1:3001';
const { db } = await import('../src/db.js');
const { auth } = await import('../src/auth.js');
const { createManagementRouter } = await import('../src/management.js');

test('every management route rejects or filters a foreign-university attack fixture under runtime RLS', async (t) => {
  const { pg, query } = await attendanceDatabase();
  t.after(() => pg.close());
  const a = await seedAttendance(query, { students: 1 });
  const b = { department: randomUUID(), person: randomUUID(), teacher: randomUUID(), room: randomUUID(), semester: randomUUID(), course: randomUUID(), offering: randomUUID() };
  const marker = 'PRIVATE-UNIVERSITY-B';
  await query("INSERT INTO member(id,\"userId\",\"organizationId\",role) VALUES('admin-a','teacher-user',$1,'owner')", [a.org]);
  for (const module of ['security', 'attendance_beta', 'assessments', 'obe', 'timetable']) {
    await query("INSERT INTO organization_entitlements(organization_id,module_key,status,changed_by_user_id) VALUES($1,$2,'active','teacher-user')", [a.org, module]);
  }
  await query('INSERT INTO organization(id,name) VALUES($1,$2)', ['org-b', marker]);
  await query("INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-b','B',$2)", [b.department, marker]);
  await query("INSERT INTO people(id,organization_id,department_id,person_type,name) VALUES($1,'org-b',$2,'faculty',$3)", [b.person, b.department, marker]);
  await query("INSERT INTO teachers(id,organization_id,department_id,person_id) VALUES($1,'org-b',$2,$3)", [b.teacher, b.department, b.person]);
  await query("INSERT INTO rooms(id,organization_id,department_id,code,name) VALUES($1,'org-b',$2,'B',$3)", [b.room, b.department, marker]);
  await query("INSERT INTO academic_semesters(id,organization_id,department_id,name,starts_on,ends_on) VALUES($1,'org-b',$2,$3,'2026-01-01','2026-12-31')", [b.semester, b.department, marker]);
  await query("INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,'org-b',$2,'B',$3)", [b.course, b.department, marker]);
  await query("INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,'org-b',$2,$3,$4,$5)", [b.offering, b.department, b.course, b.semester, b.teacher]);
  async function foreignSnapshot() {
    const tables = (await query(`SELECT c.relname,a.attname FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
      WHERE n.nspname='public' AND c.relkind='r' AND NOT a.attisdropped
        AND (a.attname IN ('organization_id','organizationId') OR (c.relname='organization' AND a.attname='id'))
      ORDER BY c.relname,a.attname`)).rows;
    const result = {};
    for (const table of tables) {
      const quote = name => '"' + name.replaceAll('"', '""') + '"';
      result[table.relname] = (await query(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS snapshot
        FROM ${quote(table.relname)} t WHERE ${quote(table.attname)}::text=$1`, ['org-b'])).rows[0].snapshot;
    }
    return result;
  }
  const originalForeignState = await foreignSnapshot();
  await pg.exec(`CREATE ROLE route_runtime NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO route_runtime;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO route_runtime;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO route_runtime;`);

  let connectionTail = Promise.resolve();
  const pool = role => ({ async connect() {
    const previous = connectionTail;
    let unlock;
    connectionTail = new Promise(resolve => { unlock = resolve; });
    await previous; // PGlite has one native connection; mimic a pool of size one.
    await pg.exec(`SET ROLE ${role}`); // fixed test-owned role names only
    return { query, release() { void pg.exec('RESET ROLE').then(unlock, unlock); } };
  } });
  const scoped = scopedDatabase(pool('route_runtime'), pool('postgres'));
  t.mock.method(db, 'query', scoped.query.bind(scoped));
  t.mock.method(db, 'connect', scoped.connect.bind(scoped));
  t.mock.method(auth.api, 'getSession', async () => ({ user: { id: 'teacher-user', role: 'user', twoFactorEnabled: true } }));
  const router = createManagementRouter();
  const app = express(); app.use(express.json()); app.use(router);
  app.use(requestErrorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, method = 'GET', body) => {
    let response;
    try { response = await fetch(base + url, { method, signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
    catch { throw new Error(`${method} ${url}: request did not complete`); }
    return { status: response.status, text: await response.text() };
  };

  // Positive controls distinguish a useful isolation check from blanket denial.
  assert.equal((await call(`/academics/offerings/${a.offering}/attendance`)).status, 200);
  for (const suffix of ['attendance', 'assessments', 'obe']) {
    assert.equal((await call(`/academics/offerings/${b.offering}/${suffix}`)).status, 404);
  }

  const ids = { organizationId: 'org-b', departmentId: b.department, personId: b.person,
    roomId: b.room, semesterId: b.semester, courseId: b.course, offeringId: b.offering,
    id: b.offering, userId: 'foreign-user', memberId: 'foreign-member', moduleKey: 'security' };
  const attack = { ...ids, name: 'Synthetic mutation', code: 'SYNTHETIC', reason: 'Synthetic tenant isolation attack',
    organizationId: 'org-b', actualRoomId: b.room, timetableEntryId: randomUUID(), students: [],
    decision: 'approve', status: 'active', enabled: true, role: 'org_admin' };
  let checked = 0;
  async function sweep(stack) {
    for (const layer of stack) {
      if (!layer.route && layer.handle?.stack) { await sweep(layer.handle.stack); continue; }
      if (!layer.route) continue;
      for (const [verb, enabled] of Object.entries(layer.route.methods)) {
        if (!enabled || !['get', 'post', 'put', 'patch', 'delete'].includes(verb)) continue;
        const url = layer.route.path.replace(/:([A-Za-z_]+)/g, (_match, key) => ids[key] || randomUUID());
        const response = await call(url, verb.toUpperCase(), verb === 'get' ? undefined : attack);
        assert.ok(response.status < 500, `${verb} ${layer.route.path}: ${response.status}`);
        assert.ok(!response.text.includes(marker), `${verb} ${layer.route.path} leaked foreign data`);
        checked += 1;
      }
    }
  }
  await sweep(router.stack);
  assert.ok(checked > 100, 'route registry was actually traversed');
  // Foreign identifiers remain unchanged after every attempted mutation.
  await connectionTail;
  await pg.exec('RESET ROLE');
  assert.deepEqual(await foreignSnapshot(), originalForeignState);
  t.diagnostic(`Swept ${checked} route/method combinations; invalid payloads may return 400. Domain-specific positive fixtures remain necessary.`);
});
