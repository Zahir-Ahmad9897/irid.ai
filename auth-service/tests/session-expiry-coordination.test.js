import test from 'node:test';
import assert from 'node:assert/strict';
import { expireFinishedClassSessions } from '../src/session-expiry.js';

test('another replica holding the sweep lock prevents expiry work', async () => {
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(sql);
    return { rows: [{ acquired: false }] };
  }, release() { calls.push('release'); } };
  assert.equal(await expireFinishedClassSessions({ connect: async () => client }), 0);
  assert.deepEqual(calls, ['BEGIN', "SELECT pg_try_advisory_xact_lock(hashtext('iridai-class-expiry')) AS acquired", 'ROLLBACK', 'release']);
});

test('connection failure resets the process guard so the next sweep can run', async (t) => {
  t.mock.method(console, 'error', () => {});
  let attempts = 0;
  const database = { connect: async () => { attempts += 1; throw new Error('unavailable'); } };
  assert.equal(await expireFinishedClassSessions(database), 0);
  assert.equal(await expireFinishedClassSessions(database), 0);
  assert.equal(attempts, 2);
});
