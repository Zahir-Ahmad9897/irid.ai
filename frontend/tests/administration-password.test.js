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

test('organization administrators can expand department administration', () => {
  assert.match(source, /useStickyState\(false, 'department-admin-expanded'\)/);
  assert.match(source, /aria-controls="department-administration-content"/);
  assert.match(source, />Enroll department</);
  assert.match(source, /departmentsExpanded && <div[^>]+><ProvisionForm kind="department" onCreated=/);
  assert.match(source, /<OrganizationDepartmentDirectory refreshKey=\{departmentDirectoryVersion\} \/>/);
  // A19: the correction queue renders first, under the page header, for the same roles and module.
  assert.match(source, /\(isOrgAdmin \|\| isDepartmentAdmin\) && attendanceEnabled && <AcademicCorrectionQueue \/>/);
  assert.match(source, /\(isOrgAdmin \|\| isDepartmentAdmin\).*attendanceEnabled \? <AcademicAdministration \/>/);
  assert.ok(source.indexOf('<AcademicCorrectionQueue />') < source.indexOf('<AcademicAdministration />'), 'queue precedes setup tools');
});
