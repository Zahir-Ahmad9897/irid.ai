import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { PostgresRateLimitStore, purgeExpiredAuthRateLimits } from '../src/rate-limit-store.js';

test('replicas share atomic counters, scopes are separate, and expiry is bounded', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(await readFile(new URL('../../backend/migrations/133_auth_rate_limits.sql', import.meta.url), 'utf8'));
  const a = new PostgresRateLimitStore(database, 'sign-in', 'synthetic-test-secret');
  const b = new PostgresRateLimitStore(database, 'sign-in', 'synthetic-test-secret');
  const other = new PostgresRateLimitStore(database, 'signup', 'synthetic-test-secret');
  for (const store of [a, b, other]) store.init({ windowMs: 60_000 });
  const hits = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).increment('192.0.2.1')));
  assert.deepEqual(hits.map((hit) => hit.totalHits).sort((x, y) => x - y), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal((await other.increment('192.0.2.1')).totalHits, 1);
  assert.equal(hits[0].resetTime instanceof Date, true);
  const stored = await database.query('SELECT key_hash FROM auth_rate_limit_counters');
  assert.ok(stored.rows.every((row) => /^[0-9a-f]{64}$/.test(row.key_hash)));
  await database.exec("UPDATE auth_rate_limit_counters SET expires_at=now()-interval '1 second'");
  assert.equal((await b.increment('192.0.2.1')).totalHits, 1);
  await a.decrement('192.0.2.1');
  await a.decrement('192.0.2.1');
  assert.equal((await a.increment('192.0.2.1')).totalHits, 1);
  await purgeExpiredAuthRateLimits(database);
  assert.equal((await database.query('SELECT count(*)::int AS count FROM auth_rate_limit_counters')).rows[0].count, 1);
  await a.resetKey('192.0.2.1');
  assert.equal((await b.increment('192.0.2.1')).totalHits, 1);
});

test('database outage cannot disable the HTTP rate limit', async (t) => {
  const app = express();
  const database = { query: async () => { throw new Error('private connection info'); } };
  app.use(rateLimit({ limit: 2, windowMs: 60_000, store: new PostgresRateLimitStore(database, 'test', 'secret') }));
  app.get('/', (_req, res) => res.json({ allowed: true }));
  app.use((_error, _req, res, _next) => res.status(503).json({ error: 'Temporarily unavailable' }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Temporarily unavailable' });
});
