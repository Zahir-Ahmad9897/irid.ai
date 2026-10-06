import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = await readFile(new URL('../src/management.js', import.meta.url), 'utf8');

test('reversible department removal preserves related records and assignments', () => {
  const route = source.slice(source.indexOf("router.delete('/organization/departments/:departmentId'"), source.indexOf("router.patch('/organization/departments/:departmentId/restore'"));
  assert.match(route, /UPDATE departments SET archived_at=NOW/);
  assert.doesNotMatch(route, /DELETE FROM department_admin_assignments/);
  assert.doesNotMatch(route, /UPDATE courses SET archived_at/);
  assert.match(source, /UPDATE departments SET archived_at=NULL/);
});

test('permanent deletion snapshots every organization administrator and requires quorum', () => {
  assert.match(source, /approvers\.rowCount<2/);
  assert.match(source, /m\.role IN \('owner','org_admin'\)/);
  assert.match(source, /department_deletion_approvals/);
  assert.match(source, /counts\.approved===counts\.total\?'approved'/);
  assert.match(source, /counts\.rejected>0\?'rejected'/);
});
