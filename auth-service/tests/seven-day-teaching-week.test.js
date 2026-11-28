import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { validateCourseCustomization } from '../src/academic-scheduling-policy.js';
import { eligibleTimetableRoomSql } from '../src/timetable-room-policy.js';

test('a listed room is available to its owner and only current named borrowers', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE room_department_grants(room_id int, department_id text, revoked_at timestamptz);
      INSERT INTO room_department_grants VALUES (1,'approved',NULL),(1,'revoked',NOW()),(2,'other-room',NULL);`);
    const result = await pg.query(`SELECT s.department_id FROM (VALUES (1,'owner',true)) r(id,department_id,borrowable)
      CROSS JOIN (VALUES ('owner'),('approved'),('revoked'),('other-room'),('unlisted')) s(department_id)
      WHERE ${eligibleTimetableRoomSql} ORDER BY 1`);
    assert.deepEqual(result.rows.map(row => row.department_id), ['approved','owner']);
  } finally { await pg.close(); }
});

test('seven short lab meetings are valid; invalid explicit frequencies are rejected', () => {
  const lab = { code: 'LA-1', title: 'Field lab', deliveryType: 'lab', sessionHours: 1.5 };
  const { value } = validateCourseCustomization({ ...lab, sessionsPerWeek: 7 });
  assert.equal(value.sessionsPerWeek, 7);
  assert.equal(value.sessionHours, 1.5);
  for (const sessionsPerWeek of [0, 1.5, 8, false, '']) {
    assert.ok(validateCourseCustomization({ ...lab, sessionsPerWeek }).error);
  }
});

test('calendar migration preserves weekday schedules and permits Sunday', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE courses (sessions_per_week smallint CHECK (sessions_per_week BETWEEN 1 AND 5));
      CREATE TABLE academic_semesters (active_days smallint CHECK (active_days BETWEEN 1 AND 5),
        active_weekdays smallint[] CHECK (cardinality(active_weekdays) BETWEEN 1 AND 5));
      INSERT INTO academic_semesters VALUES (2, '{1,3}');`);
    await pg.exec(await readFile(new URL('../../backend/migrations/132_seven_day_teaching_week.sql', import.meta.url), 'utf8'));
    assert.deepEqual((await pg.query('SELECT active_weekdays FROM academic_semesters')).rows[0].active_weekdays, [1,3]);
    await pg.exec("INSERT INTO courses VALUES (7); INSERT INTO academic_semesters VALUES (2,'{6,7}');");
    await assert.rejects(pg.exec('INSERT INTO courses VALUES (8)'), /check constraint/);
    await assert.rejects(pg.exec("INSERT INTO academic_semesters VALUES (1,'{8}')"), /check constraint/);
  } finally { await pg.close(); }
});
