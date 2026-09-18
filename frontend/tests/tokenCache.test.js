import test from 'node:test';
import assert from 'node:assert/strict';
import { createTokenCache } from '../src/lib/tokenCache.js';

const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.x`;

test('live requests reuse a token until its safety window', async () => {
  let calls = 0, time = 1_000_000;
  const cache = createTokenCache(async () => { calls += 1; return jwt((time + 120_000) / 1000); }, () => time);
  for (let index = 0; index < 1000; index += 1) assert.equal(await cache.get(), await cache.get());
  assert.equal(calls, 1);
  time += 91_000;
  await cache.get();
  assert.equal(calls, 2);
});

test('concurrent requests share one token operation and failures are retryable', async () => {
  let calls = 0;
  const cache = createTokenCache(async () => {
    calls += 1;
    if (calls === 1) throw new Error('temporary');
    return jwt(5000);
  }, () => 1_000_000);
  await assert.rejects(() => cache.get(), /temporary/);
  const values = await Promise.all(Array.from({ length: 50 }, () => cache.get()));
  assert.equal(new Set(values).size, 1);
  assert.equal(calls, 2);
  cache.clear();
  await cache.get();
  assert.equal(calls, 3);
});
