import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/management-api.js', import.meta.url), 'utf8');

test('department administration exposes per-semester active teaching days', () => {
  assert.match(administration, /function SemesterActiveDaysTable/);
  assert.match(administration, /role === 'department_admin'/);
  assert.match(administration, /'Sat', 'Sun'/);
  assert.match(administration, /type="checkbox" checked=\{days.includes/);
  assert.match(administration, /setSemesterActiveDays\(semester\.id, days\.length, days\)/);
});

test('generator converts each semester day count into Monday-first solver indexes', () => {
  assert.match(generator, /length: Math\.min\(7, Math\.max\(1, Number\(s\.activeDays\) \|\| 5\)\)/);
  assert.match(generator, /\(_, day\) => day/);
  assert.match(api, /academic\/semesters\/\$\{encodeURIComponent\(semesterId\)\}\/active-days/);
});
