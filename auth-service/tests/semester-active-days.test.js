import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../backend/migrations/112_semester_active_days.sql', import.meta.url), 'utf8');
const route = management.slice(
  management.indexOf("router.patch('/academic/semesters/:semesterId/active-days'"),
  management.indexOf("router.patch('/academic/semesters/:semesterId'", management.indexOf("active-days") + 1),
);

test('entitled admins can update only an active in-scope semester weekday set', () => {
  assert.match(route, /academicSchedulingActor\(request\)/);
  assert.match(route, /\$3::uuid\[\] IS NULL OR department_id=ANY\(\$3\)/);
  assert.match(route, /AND is_active AND archived_at IS NULL/);
  assert.match(route, /Number\.isInteger\(activeDays\)/);
  assert.match(route, /active_weekdays=\$2::smallint\[\]/);
  assert.match(route, /unique weekdays from Monday through Friday/);
  assert.match(route, /SET_SEMESTER_ACTIVE_DAYS/);
});

test('semester active days are constrained from one through five', () => {
  assert.match(migration, /active_days SMALLINT NOT NULL DEFAULT 5/);
  assert.match(migration, /CHECK \(active_days BETWEEN 1 AND 5\)/);
  assert.match(management, /active_days AS "activeDays"/);
});
