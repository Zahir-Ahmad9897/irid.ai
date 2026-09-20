import test from 'node:test';
import assert from 'node:assert/strict';
import { permanentOrganizationDeletionDenied } from '../src/organization-lifecycle.js';

test('permanent organization deletion fails closed', () => {
  const policy = permanentOrganizationDeletionDenied();
  assert.deepEqual(policy, {
    allowed: false,
    status: 409,
    message: 'Permanent organization deletion is disabled. Suspend the organization through the governed lifecycle workflow instead.',
  });
  assert.equal(Object.isFrozen(policy), true);
});
