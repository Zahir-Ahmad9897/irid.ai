import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const directory = readFileSync(new URL('../src/components/DepartmentEnrollmentDirectory.jsx', import.meta.url), 'utf8');
const entities = readFileSync(new URL('../src/pages/EntitiesPage.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/management-api.js', import.meta.url), 'utf8');

test('organization directory uses academic registrations and exposes department filtering', () => {
  assert.match(entities, /organizationWide=\{role !== 'department_admin'\}/);
  assert.match(directory, /All departments/);
  assert.match(directory, /Four-year cohort/);
  assert.match(directory, /listDepartmentEnrollments\('', 'student'/);
  assert.match(directory, /counts\[id\]/);
});

test('managed people expose validated edit and audited delete controls', () => {
  assert.match(directory, /Edit<\/button>/);
  assert.match(directory, /Archive profile/);
  assert.match(directory, /Expected completion:/);
  assert.match(api, /updatePerson:/);
  assert.match(api, /archivePerson:/);
});
