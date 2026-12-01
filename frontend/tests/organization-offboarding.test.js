import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PURGE_GRACE_DAYS, deletionAvailableFrom } from '../src/lib/organizationOffboarding.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('FR-TENANT-OFFBOARD-001: deletion date follows the 30-day grace period shared with the server', () => {
  const server = read('../../auth-service/src/organization-offboarding.js');
  assert.match(server, new RegExp(`PURGE_GRACE_DAYS = ${PURGE_GRACE_DAYS};`));
  const now = new Date('2026-12-01T12:00:00Z');
  assert.equal(deletionAvailableFrom('2026-11-20T12:00:00Z', now), '2026-12-20');
  assert.equal(deletionAvailableFrom('2026-10-01T12:00:00Z', now), null);
  assert.equal(deletionAvailableFrom(undefined, now), 'an unknown date', 'an unknown suspension date never enables deletion');
});

test('FR-TENANT-OFFBOARD-001: suspended organizations offer export and guarded permanent deletion', () => {
  const ui = read('../src/components/OrganizationDirectory.jsx');
  const api = read('../src/management-api.js');
  assert.match(api, /\/export`, \{\s*method: 'POST'/);
  assert.match(api, /\/purge`, \{ method: 'POST'/);
  assert.match(ui, /aria-label=\{`Export data of \$\{organization\.name\}`\}/);
  assert.match(ui, /Deletion available from \{deletionAvailableFrom\(organization\.lifecycleChangedAt\)\}/);
  assert.match(ui, /offboardingInput\.confirmation\.trim\(\) !== offboarding\?\.organization\.name/, 'delete stays disabled until the exact name is typed');
  assert.match(ui, /It cannot be undone/);
});
