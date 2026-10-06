import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const selector = readFileSync(new URL('../src/components/TeacherCourseSelector.jsx', import.meta.url), 'utf8');
const sharing = readFileSync(new URL('../src/components/ResourceSharingPanel.jsx', import.meta.url), 'utf8');
const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');

test('department faculty editor exposes searchable primary and secondary course checklists', () => {
  assert.match(administration, /TeacherCourseSelector/);
  assert.match(selector, /Primary courses/);
  assert.match(selector, /Secondary courses/);
  assert.match(selector, /Search by course, code, or department/);
  assert.match(selector, /course\.departmentId === homeDepartmentId/);
  assert.match(selector, /course\.departmentId !== homeDepartmentId/);
  assert.match(selector, /activeCourseIds/);
  assert.match(selector, /Assign active home-department courses/);
  assert.doesNotMatch(generator, /const teacher = scopedTeachers\.find/);
});

test('department resource-sharing page submits and reviews room or lab requests', () => {
  assert.match(administration, /resource sharing/);
  assert.match(sharing, /Resource department/);
  assert.match(sharing, /Room or lab/);
  assert.match(sharing, /requestSchedulingResource/);
  assert.match(sharing, /reviewSchedulingResource/);
  assert.match(sharing, /Requests awaiting your decision/);
});

test('every generation receives a fresh variation seed and true resource ownership', () => {
  assert.match(generator, /const createGenerationSeed = \(previousSeed\)/);
  assert.match(generator, /while \(seed === previousSeed\)/);
  assert.match(generator, /generation_seed: createGenerationSeed\(generated\?\.snapshot\?\.config\?\.generation_seed\)/);
  assert.match(generator, /home_dept: t\.departmentId/);
  assert.match(generator, /dept: r\.departmentId/);
  assert.match(generator, /approved_course_ids: t\.approvedCourseIds/);
  assert.match(generator, /assignment\.semesterId === course\.activeSemesterId/);
});
