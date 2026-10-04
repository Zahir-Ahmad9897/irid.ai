import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');

test('supervised projects are excluded from weekly timetable readiness', () => {
  assert.match(generator, /course\.schedulingMode === 'supervised'/);
  assert.match(generator, /Supervised projects excluded/);
  assert.match(generator, /require no timetable teacher, room, or weekly slot/);
});

test('academic setup exposes an explicit reversible project classification', () => {
  assert.match(administration, /Course scheduling classification/);
  assert.match(administration, /Mark as.*supervised project/);
  assert.match(administration, /setCourseSchedulingMode/);
});
