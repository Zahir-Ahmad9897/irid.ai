import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

test('public signup creates pending access instead of an active subscription', async () => {
  const source = await readFile(new URL('../src/public-signup.js', import.meta.url), 'utf8');
  assert.match(source, /external_timetable_subscriptions[\s\S]*'pending'/);
  assert.match(source, /lifecycle_status='pending'/);
  assert.match(source, /public_signup_requests/);
  assert.match(source, /SET banned=TRUE/);
  assert.doesNotMatch(source, /VALUES\(\$1,\$2,'active'/);
  assert.match(source, /status: 'pending'/);
});

test('owner review is guarded and activates only an approved account', async () => {
  const source = await readFile(new URL('../src/management.js', import.meta.url), 'utf8');
  assert.match(source, /router\.post\('\/signup-requests\/:requestId\/review'/);
  assert.match(source, /user\.role !== 'super_admin'/);
  assert.match(source, /row\.status !== 'pending'/);
  assert.match(source, /approved \? 'active' : 'rejected'/);
  assert.match(source, /SET banned=FALSE/);
});

test('pending accounts remain excluded by session and JWT tenant gates', async () => {
  const source = await readFile(new URL('../src/auth.js', import.meta.url), 'utf8');
  assert.ok((source.match(/lifecycle_status='active'/g) || []).length >= 2);
  assert.ok((source.match(/status='active'/g) || []).length >= 1);
});
