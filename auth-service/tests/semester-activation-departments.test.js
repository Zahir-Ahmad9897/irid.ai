import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const route = source.slice(source.indexOf("router.patch('/academic/semesters/:semesterId/active'"), source.indexOf("router.patch('/academic/semesters/:semesterId'", source.indexOf("router.patch('/academic/semesters/:semesterId/active'") + 1));

test('semester activation validates and applies every selected department', () => {
  assert.match(route, /Select at least one department to activate this semester/);
  assert.match(route, /id=ANY\(\$2::uuid\[\]\)/);
  assert.match(route, /for \(const departmentId of selectedDepartments\)/);
  assert.match(route, /archived_at=NULL,is_active=\$1/);
  assert.doesNotMatch(route, /academic_semesters[^`]*created_at/);
  assert.match(route, /departmentsUpdated:\s*updatedIds\.length/);
});
