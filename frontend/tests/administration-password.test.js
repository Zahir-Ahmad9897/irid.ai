import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/pages/AdministrationPage.jsx', import.meta.url), 'utf8');

test('administrator provisioning requires matching password confirmation', () => {
  assert.match(source, /label="Confirm password"/);
  assert.match(source, /account\.password !== confirmPassword/);
  assert.match(source, /Passwords do not match/);
  assert.match(source, /role="alert"/);
  assert.doesNotMatch(source, /\.\.\.account,\s*confirmPassword/);
});

test('organization administrators delegate academic scheduling to department administrators', () => {
  assert.match(source, /isOrgAdmin && <><ProvisionForm kind="department" \/><OrganizationDepartmentDirectory \/><\/>/);
  assert.match(source, /isDepartmentAdmin && <>\{attendanceEnabled \? <AcademicAdministration \/>/);
});
