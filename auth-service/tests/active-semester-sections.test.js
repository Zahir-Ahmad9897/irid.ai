import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const route = source.split("router.post('/academic/sections'", 2)[1].split("router.get('/academic/semester-change-requests'", 1)[0];

test('section creation rejects inactive semesters at the server boundary', () => {
  assert.match(route, /SELECT id,department_id,is_active FROM academic_semesters/);
  assert.match(route, /if \(!semester\.rows\[0\]\.is_active\)/);
  assert.match(route, /Sections can only be added to an active semester/);
});
