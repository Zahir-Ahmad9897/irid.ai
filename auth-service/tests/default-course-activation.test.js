import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../../backend/migrations/123_default_courses_active.sql', import.meta.url),
  'utf8',
);
const teacherMigration = readFileSync(
  new URL('../../backend/migrations/124_default_teacher_courses_active.sql', import.meta.url),
  'utf8',
);

test('existing catalog courses default to their matching active semester', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS semester_id UUID REFERENCES academic_semesters/);
  assert.match(migration, /course\.active_semester_id IS NULL/);
  assert.match(migration, /course\.archived_at IS NULL/);
  assert.match(migration, /curriculum_semester\.id = course\.semester_id/);
  assert.match(migration, /active_semester\.department_id = course\.department_id/);
  assert.match(migration, /active_semester\.academic_level = curriculum_semester\.academic_level/);
  assert.match(migration, /active_semester\.is_active/);
  assert.match(migration, /active_semester\.archived_at IS NULL/);
});

test('existing teacher course enrollments default to active assignments', () => {
  assert.match(teacherMigration, /CREATE TABLE IF NOT EXISTS teacher_course_qualifications/);
  assert.match(teacherMigration, /INSERT INTO teacher_course_assignments/);
  assert.match(teacherMigration, /FROM teacher_course_qualifications AS qualification/);
  assert.match(teacherMigration, /course\.active_semester_id/);
  assert.match(teacherMigration, /active_semester\.is_active/);
  assert.match(teacherMigration, /ON CONFLICT \(teacher_id,course_id,semester_id\) DO UPDATE/);
  assert.match(teacherMigration, /archived_at = NULL/);
});
