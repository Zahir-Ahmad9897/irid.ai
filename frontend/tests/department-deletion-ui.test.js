import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/components/OrganizationDepartmentDirectory.jsx', import.meta.url), 'utf8');

test('department administration separates reversible removal from governed erasure', () => {
  assert.match(source, /Remove from UI/);
  assert.match(source, />Remove admin<\/button>/);
  assert.match(source, /disabled=\{!department\.administratorMemberId\}/);
  assert.match(source, /Request permanent deletion/);
  assert.match(source, /disabled=\{Boolean\(department\.deletionStatus\)\}/);
  assert.match(source, /Restore/);
  assert.match(source, /every registered organization administrator/);
  assert.match(source, /review\(item, 'approved'\)/);
  assert.match(source, /review\(item, 'rejected'\)/);
});
