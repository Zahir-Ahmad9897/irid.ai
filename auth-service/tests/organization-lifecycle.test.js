import { readFile } from 'node:fs/promises';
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
    message: 'Direct organization deletion is disabled. Suspend the organization, export its data, then use permanent deletion after 30 days.',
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

test('session and JWT tenant selection require an active organization', async () => {
  const source = await readFile(new URL('../src/auth.js', import.meta.url), 'utf8');
  const lifecycleGuards = source.match(/o\.lifecycle_status='active'/g) || [];
  assert.ok(lifecycleGuards.length >= 2);
});
