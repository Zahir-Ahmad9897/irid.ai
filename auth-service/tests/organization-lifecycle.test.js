import test from 'node:test';
import assert from 'node:assert/strict';
import {
  permanentOrganizationDeletionDenied,
  validateOrganizationSuspension,
} from '../src/organization-lifecycle.js';

test('permanent organization deletion fails closed', () => {
  const policy = permanentOrganizationDeletionDenied();
  assert.deepEqual(policy, {
    allowed: false,
    status: 409,
    message: 'Permanent organization deletion is disabled. Suspend the organization through the governed lifecycle workflow instead.',
  });
  assert.equal(Object.isFrozen(policy), true);
});

test('organization suspension requires a reason and exact-name confirmation', () => {
  assert.throws(
    () => validateOrganizationSuspension({ reason: 'too short', confirmation: 'UET' }, 'UET'),
    /between 10 and 500/,
  );
  assert.throws(
    () => validateOrganizationSuspension({ reason: 'Security review requested.', confirmation: 'uet' }, 'UET'),
    /exact organization name/,
  );
  assert.deepEqual(
    validateOrganizationSuspension(
      { reason: '  Security review requested.  ', confirmation: 'UET' },
      'UET',
    ),
    { reason: 'Security review requested.', confirmation: 'UET' },
  );
});
