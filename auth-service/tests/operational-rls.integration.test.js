import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance } from './helpers/attendance-db.js';

test('forced RLS isolates direct and inherited tenant tables for runtime and owner roles', async (t) => {
  const { pg, query } = await attendanceDatabase();
  t.after(() => pg.close());
  const a = await seedAttendance(query, { students: 1 });
  // Seed the second organization using privileged migration/test fixture access.
  const b = { department: randomUUID(), person: randomUUID() };
  await query("INSERT INTO organization(id,name) VALUES('org-b','B')");
  await query("INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-b','B','B private')", [b.department]);
  await query("INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number) VALUES($1,'org-b',$2,'student','B student','B-1')", [b.person, b.department]);
  // Simulate a legacy inconsistent link; runtime reads must also hide it.
  await query('INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)', [a.offering, b.person]);
  await pg.exec(`CREATE ROLE rls_runtime NOSUPERUSER NOBYPASSRLS;
    CREATE ROLE rls_owner NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO rls_runtime,rls_owner;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO rls_runtime,rls_owner;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO rls_runtime,rls_owner;`);
  const missing = await query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='r' AND a.attname IN ('organization_id','organizationId')
      AND NOT(c.relrowsecurity AND c.relforcerowsecurity)`);
  assert.deepEqual(missing.rows, []);

  await pg.exec('SET ROLE rls_runtime');
  assert.deepEqual((await query('SELECT id FROM departments')).rows, []);
  assert.deepEqual((await query('SELECT student_id FROM course_enrollments')).rows, []);
  await assert.rejects(query("INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-b','X','Blocked')", [randomUUID()]), /row-level security/);

  await pg.exec('BEGIN');
  await query("SELECT set_config('iridai.tenant_id',$1,true)", [a.org]);
  assert.deepEqual((await query('SELECT id FROM departments')).rows, [{ id: a.department }]);
  assert.deepEqual((await query('SELECT student_id FROM course_enrollments')).rows, [{ student_id: a.students[0] }]);
  assert.equal((await query('UPDATE people SET name=$1 WHERE id=$2 RETURNING id', ['leak', b.person])).rowCount, 0);
  assert.equal((await query('DELETE FROM departments WHERE id=$1 RETURNING id', [b.department])).rowCount, 0);
  await pg.exec('COMMIT');
  assert.deepEqual((await query('SELECT id FROM departments')).rows, []); // pooled scope cleared

  await pg.exec('BEGIN');
  await query("SELECT set_config('iridai.tenant_id',$1,true)", [a.org]);
  await assert.rejects(query('INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)', [a.offering, b.person]), /row-level security/);
  await pg.exec('ROLLBACK');

  await pg.exec('BEGIN');
  await query("SELECT set_config('iridai.tenant_id',$1,true)", ['org-b']);
  assert.deepEqual((await query('SELECT id FROM departments')).rows, [{ id: b.department }]);
  await pg.exec('COMMIT; RESET ROLE');

  // FORCE must work for a non-superuser table owner too.
  await pg.exec('ALTER TABLE departments OWNER TO rls_owner; SET ROLE rls_owner');
  assert.deepEqual((await query('SELECT id FROM departments')).rows, []);
  await pg.exec('RESET ROLE');
});
