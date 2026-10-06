import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');

test('readiness failures identify affected courses and provide repair navigation', () => {
  assert.match(generator, /missingTeacherCourses\.map/);
  assert.match(generator, /course\.code/);
  assert.match(generator, /Fix teacher assignments/);
  assert.match(generator, /\/administration#academic-scheduling/);
});

test('repair navigation opens the relevant academic editor', () => {
  assert.match(generator, /sessionStorage\.setItem\('academic-kind'/);
  assert.match(generator, /sessionStorage\.setItem\('academic-admin-expanded'/);
  assert.match(administration, /id="academic-scheduling"/);
});

test('every resource readiness failure offers contextual recovery guidance', () => {
  for (const label of ['Add or edit teachers', 'Add or edit rooms', 'Activate semesters', 'Activate teacher courses']) {
    assert.match(generator, new RegExp(label));
  }
});
