import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');

test('organization department directory returns the most recent departments first', () => {
  const route = source.slice(source.indexOf("router.get('/organization/departments'"), source.indexOf("router.delete('/organization/departments"));
  assert.match(route, /ORDER BY d\.created_at DESC, d\.name/);
});
