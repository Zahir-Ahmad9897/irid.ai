import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PostgresRateLimitStore } from '../src/rate-limit-store.js';
import { ACCOUNT_SIGN_IN_LIMIT, createSignInLockout, signInAccountKey } from '../src/sign-in-lockout.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

async function lockoutFixture(t) {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(await read('../../backend/migrations/133_auth_rate_limits.sql'));
  return { database, lockout: createSignInLockout(new PostgresRateLimitStore(database, 'sign-in-account', 'synthetic-test-secret')) };
}

test('FR-AUTH-LOCKOUT-001: the 11th attempt on one account is refused, other accounts are unaffected', async (t) => {
  const { lockout } = await lockoutFixture(t);
  for (let i = 0; i < ACCOUNT_SIGN_IN_LIMIT; i += 1) assert.equal(await lockout.allow('victim@uni.example'), true);
  assert.equal(await lockout.allow('victim@uni.example'), false);
  assert.equal(await lockout.allow(' VICTIM@Uni.Example '), false, 'case and spaces must not bypass the counter');
  assert.equal(await lockout.allow('classmate@uni.example'), true, 'a shared campus IP must not lock other people out');
});

test('FR-AUTH-LOCKOUT-001: success clears the counter; expiry reopens the account', async (t) => {
  const { database, lockout } = await lockoutFixture(t);
  for (let i = 0; i < ACCOUNT_SIGN_IN_LIMIT - 1; i += 1) await lockout.allow('user@uni.example');
  await lockout.succeeded('user@uni.example');
  for (let i = 0; i < ACCOUNT_SIGN_IN_LIMIT; i += 1) assert.equal(await lockout.allow('user@uni.example'), true);
  assert.equal(await lockout.allow('user@uni.example'), false);
  await database.exec("UPDATE auth_rate_limit_counters SET expires_at=now()-interval '1 second'");
  assert.equal(await lockout.allow('user@uni.example'), true);
});

test('FR-AUTH-LOCKOUT-001: emails are stored only as keyed hashes and junk input is ignored', async (t) => {
  const { database, lockout } = await lockoutFixture(t);
  await lockout.allow('private.person@uni.example');
  const rows = (await database.query('SELECT scope,key_hash FROM auth_rate_limit_counters')).rows;
  assert.deepEqual(rows.map((row) => row.scope), ['sign-in-account']);
  assert.match(rows[0].key_hash, /^[0-9a-f]{64}$/);
  assert.equal(signInAccountKey(undefined), null);
  assert.equal(signInAccountKey('x'.repeat(321)), null);
  assert.equal(await lockout.allow({ $ne: '' }), true, 'non-string input is not counted or crashed on');
});

test('FR-AUTH-LOCKOUT-001: auth wires the account limit and the per-IP limit tolerates a campus NAT', async () => {
  const auth = await read('../src/auth.js');
  const server = await read('../src/server.js');
  assert.match(auth, /ctx\.path !== ACCOUNT_SIGN_IN_PATH/);
  assert.match(auth, /APIError\('TOO_MANY_REQUESTS'/);
  assert.match(auth, /ctx\.context\.newSession\) await signInLockout\.succeeded/);
  assert.match(server, /sharedLimiter\('sign-in', 15 \* 60 \* 1000, 100\)/);
});
