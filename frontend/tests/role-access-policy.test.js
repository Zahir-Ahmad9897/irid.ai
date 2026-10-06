import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveEffectiveRole, roleHomePath } from '../src/role-access-policy.js';

test('organization owner is presented as organization administrator', () => {
  const role = resolveEffectiveRole(
    { user: { role: 'user' } },
    { memberships: [{ role: 'owner' }] },
  );
  assert.equal(role, 'org_admin');
  assert.equal(roleHomePath(role), '/dashboard');
});

test('department administrator opens the scoped institutional overview', () => {
  assert.equal(
    resolveEffectiveRole({ user: { role: 'user' } }, { memberships: [{ role: 'department_admin' }] }),
    'department_admin',
  );
  assert.equal(roleHomePath('department_admin'), '/dashboard');
});

test('teacher opens My tasks regardless of subscribed academic modules', () => {
  assert.equal(roleHomePath('teacher'), '/tasks');
  assert.equal(roleHomePath('teacher', { attendance_beta: true, obe: true, assessments: true }), '/tasks');
});

test('security reviewer and platform administrator open their authorized workspaces', () => {
  assert.equal(roleHomePath('log_viewer'), '/logs');
  assert.equal(roleHomePath('super_admin'), '/administration');
});

test('provisioned student membership opens the announcements inbox', () => {
  assert.equal(
    resolveEffectiveRole({ user: { role: 'user' } }, { memberships: [{ role: 'student' }] }),
    'student',
  );
  assert.equal(roleHomePath('student'), '/announcements');
});
