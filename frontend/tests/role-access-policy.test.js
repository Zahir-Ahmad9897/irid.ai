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

test('teacher home follows subscribed work priority', () => {
  assert.equal(roleHomePath('teacher', { attendance_beta: true, obe: true, assessments: true }), '/teaching');
  assert.equal(roleHomePath('teacher', { obe: true, assessments: true }), '/obe');
  assert.equal(roleHomePath('teacher', { assessments: true }), '/gradebook');
  assert.equal(roleHomePath('teacher', {}), '/announcements');
});

test('security reviewer and platform administrator open their authorized workspaces', () => {
  assert.equal(roleHomePath('log_viewer'), '/logs');
  assert.equal(roleHomePath('super_admin'), '/administration');
});

test('student records do not accidentally become authenticated operator roles', () => {
  assert.equal(
    resolveEffectiveRole({ user: { role: 'user' } }, { memberships: [{ role: 'student' }] }),
    null,
  );
});
