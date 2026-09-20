import assert from 'node:assert/strict';
import test from 'node:test';
import { canManageAcademicScheduling } from '../src/academic-scheduling-policy.js';

test('only an entitled department administrator manages academic scheduling', () => {
  assert.equal(canManageAcademicScheduling({ role: 'department_admin', attendanceEnabled: true }), true);
  assert.equal(canManageAcademicScheduling({ role: 'department_admin', attendanceEnabled: false }), false);
  assert.equal(canManageAcademicScheduling({ role: 'org_admin', attendanceEnabled: true }), false);
  assert.equal(canManageAcademicScheduling({ role: 'owner', attendanceEnabled: true }), false);
  assert.equal(canManageAcademicScheduling(null), false);
});
