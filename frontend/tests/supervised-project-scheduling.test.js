import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');

test('course activation replaces supervised-project classification', () => {
  assert.doesNotMatch(generator, /Supervised projects excluded/);
  assert.match(generator, /course\.activeSemesterId/);
});

test('academic setup exposes semester activation and no supervised-project control', () => {
  assert.match(administration, /Course register/);
  assert.match(administration, /course\.activeSemesterId \? 'Deactivate' : 'Activate'/);
  assert.match(administration, />Edit<\/button>/);
  assert.match(administration, />Remove<\/button>/);
  assert.match(administration, /scoped\(catalog\.courses\)\.slice\(0, visibleCount\)/);
  assert.match(administration, /See all courses/);
  assert.doesNotMatch(administration, /Mark as.*supervised project/);
  assert.doesNotMatch(administration, /course-activation-title/);
});
