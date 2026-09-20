import test from 'node:test';
import assert from 'node:assert/strict';
import { withTenantTransaction } from '../src/db.js';
import { db } from '../src/db.js';

test('tenant transaction sets transaction-local scope before work', async (t) => {
  const calls = [];
  const client = {
    query: async (sql, params) => { calls.push([sql, params]); },
    release: () => calls.push(['release']),
  };
  t.mock.method(db, 'connect', async () => client);
  const result = await withTenantTransaction(' org-1 ', async () => 'done');
  assert.equal(result, 'done');
  assert.deepEqual(calls, [
    ['BEGIN', undefined],
    ["SELECT set_config('iridai.tenant_id', $1, true)", ['org-1']],
    ['COMMIT', undefined],
    ['release'],
  ]);
});

test('tenant transaction rolls back and rejects missing scope', async (t) => {
  await assert.rejects(() => withTenantTransaction('', async () => {}), /non-empty organization ID/);
  const calls = [];
  const client = {
    query: async (sql) => { calls.push(sql); },
    release: () => calls.push('release'),
  };
  t.mock.method(db, 'connect', async () => client);
  await assert.rejects(
    () => withTenantTransaction('org-1', async () => { throw new Error('failed'); }),
    /failed/,
  );
  assert.deepEqual(calls, ['BEGIN', "SELECT set_config('iridai.tenant_id', $1, true)", 'ROLLBACK', 'release']);
});
