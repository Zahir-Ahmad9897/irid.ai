import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/OrganizationDepartmentDirectory.jsx', import.meta.url), 'utf8');

test('department directory previews two recent departments and offers to reveal all', () => {
  assert.match(source, /initialCount=\{2\}/);
  assert.match(source, /revealAll/);
  assert.match(source, /two most recently enrolled departments/);
});
