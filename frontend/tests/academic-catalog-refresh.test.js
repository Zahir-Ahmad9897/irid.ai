import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');

test('academic catalog refreshes after an administrator returns to the tab', () => {
  assert.match(source, /window\.addEventListener\('focus', refreshWhenVisible\)/);
  assert.match(source, /document\.addEventListener\('visibilitychange', refreshWhenVisible\)/);
  assert.match(source, /window\.removeEventListener\('focus', refreshWhenVisible\)/);
  assert.match(source, /document\.removeEventListener\('visibilitychange', refreshWhenVisible\)/);
});
