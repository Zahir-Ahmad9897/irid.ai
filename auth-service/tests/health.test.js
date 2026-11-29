import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadinessHandler } from '../src/health.js';

function response() {
  return { code: 200, headers: {}, status(code) { this.code = code; return this; },
    set(key, value) { this.headers[key] = value; return this; },
    json(body) { this.body = body; return this; } };
}

test('readiness probes the database with a bounded query', async () => {
  const reply = response();
  let query;
  await createReadinessHandler({ query: async (value) => { query = value; } })({}, reply);
  assert.deepEqual(query, { text: 'SELECT 1 AS ready', query_timeout: 3000 });
  assert.equal(reply.code, 200);
  assert.deepEqual(reply.body, { status: 'healthy', databaseReady: true });
});

test('database failure returns retryable 503 without connection details', async () => {
  const reply = response();
  await createReadinessHandler({ query: async () => { throw new Error('private database detail'); } })({}, reply);
  assert.equal(reply.code, 503);
  assert.equal(reply.headers['Retry-After'], '5');
  assert.deepEqual(reply.body, { status: 'degraded', databaseReady: false });
});
