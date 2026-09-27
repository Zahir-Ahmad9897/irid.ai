import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/management-api.js', import.meta.url), 'utf8');

test('organization admin must select departments before semester activation', () => {
  assert.match(source, /setSemesterActivation\(\{ semester, departmentIds: \[semester\.departmentId\] \}\)/);
  assert.match(source, /Activate for selected departments/);
  assert.match(source, /<DepartmentMultiSelect departments=\{departments\} value=\{semesterActivation\.departmentIds\}/);
  assert.match(api, /setSemesterActive: \(semesterId, active, departmentIds = \[\]\)/);
});
