import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('archived semesters release their names while active names remain unique per department', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE academic_semesters (
      id text PRIMARY KEY, department_id text NOT NULL, name text NOT NULL,
      archived_at timestamptz, CONSTRAINT academic_semesters_department_id_name_key UNIQUE (department_id, name)
    );`);
    await pg.exec("INSERT INTO academic_semesters(id, department_id, name, archived_at) VALUES ('old', 'department', '7th', NOW())");
    const migration = await readFile(new URL('../../backend/migrations/111_active_semester_name_uniqueness.sql', import.meta.url), 'utf8');
    await pg.exec(migration);
    await pg.exec("INSERT INTO academic_semesters(id, department_id, name) VALUES ('current', 'department', '7th')");
    await assert.rejects(pg.exec("INSERT INTO academic_semesters(id, department_id, name) VALUES ('duplicate', 'department', '7th')"), /unique/i);
    await pg.exec("INSERT INTO academic_semesters(id, department_id, name) VALUES ('another-department', 'other', '7th')");
  } finally {
    await pg.close();
  }
});
