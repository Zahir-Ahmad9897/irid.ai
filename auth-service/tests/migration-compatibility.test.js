import test from 'node:test';
import assert from 'node:assert/strict';
import { isCompatibleAppliedMigration } from '../src/migrations.js';

const legacy = {
  name: '100_biometric_rate_limits.sql',
  applied: '245e5c2a1980339406043fbbd093e6d5ea05d349a67f884b7add1d0478127e99',
  current: '80a0df8172ec8886c78a60c07bacc40cbff1ee3daf582259e4b81627b385315e',
};

test('known historical checksum requires the expected schema', async () => {
  const client = { query: async () => ({ rows: [{ relations: 4, has_column: true, has_constraint: true }] }) };
  assert.equal(await isCompatibleAppliedMigration(client, legacy.name, legacy.applied, legacy.current), true);
  assert.equal(await isCompatibleAppliedMigration(client, legacy.name, 'unrecognized', legacy.current), false);
  assert.equal(await isCompatibleAppliedMigration(client, legacy.name, legacy.applied, 'changed-file'), false);
  assert.equal(await isCompatibleAppliedMigration(client, 'other.sql', legacy.applied, legacy.current), false);
  client.query = async () => ({ rows: [{ relations: 3, has_column: true, has_constraint: true }] });
  assert.equal(await isCompatibleAppliedMigration(client, legacy.name, legacy.applied, legacy.current), false);
});
