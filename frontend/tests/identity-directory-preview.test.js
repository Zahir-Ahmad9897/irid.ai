import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const organizationDirectory = readFileSync(new URL('../src/pages/EntitiesPage.jsx', import.meta.url), 'utf8');
const departmentDirectory = readFileSync(new URL('../src/components/DepartmentEnrollmentDirectory.jsx', import.meta.url), 'utf8');

test('organization student and faculty directories use progressive previews', () => {
  assert.match(organizationDirectory, /<LatestItems items=\{selectedIdentities\}/);
  assert.match(organizationDirectory, /visibleIdentities\.map/);
});

test('department enrollment directory uses the same compact-list rule', () => {
  assert.match(departmentDirectory, /<LatestItems items=\{state\.enrollments\}/);
  assert.match(departmentDirectory, /items\.map/);
});
