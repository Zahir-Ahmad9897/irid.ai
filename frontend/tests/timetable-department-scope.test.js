import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/management-api.js', import.meta.url), 'utf8');

test('department admins are fixed to their catalog department and organization admins can select all', () => {
  assert.match(generator, /departmentAdmin \? departments\.map/);
  assert.match(generator, /Select all departments/);
  assert.match(generator, /activeSemesters = .*semester\.isActive && selected\.has\(semester\.departmentId\)/);
  assert.match(generator, /filter\(\(section\) => activeSemesterIds\.has\(section\.batch_id\)\)/);
  assert.match(generator, /departments: \(catalog\.allDepartments \|\| departments\)\.map/);
  assert.match(generator, /course\.activeSemesterId/);
  assert.match(generator, /allowedDepartmentIds/);
  assert.match(generator, /allowed_departments: r\.allowedDepartmentIds \|\| \[\]/);
  assert.match(generator, /time_limit_sec: Math\.min\(300, Math\.max\(60, selectedDepartmentIds\.length \* 60\)\)/);
  assert.match(generator, /enforce_ownership: true/);
  assert.match(generator, /approvedCourseIds.*some\(\(courseId\) => scopedCourseIds\.has\(courseId\)\)/s);
  assert.match(generator, /Active teacher courses/);
  assert.match(generator, /Teacher-assigned active courses/);
  assert.match(generator, /missingTeacherAssignments === 0/);
  assert.match(generator, /courseSectionAssignments/);
  assert.match(generator, /solverId: `\$\{course\.id\}:\$\{assignment\.sectionId\}`/);
  assert.match(generator, /assignedTeacherId: assignment\.teacherId/);
  assert.match(generator, /sections: c\.sectionIds/);
  assert.match(generator, /batch: c\.activeSemesterId/);
  assert.match(generator, /teacher: c\.assignedTeacherId/);
  assert.match(generator, /const generateBlocked = status\.pending \|\| !timeWindowValid \|\| selectedDepartmentIds\.length === 0 \|\| !generationReady \|\| !confirmed/);
  assert.match(generator, /disabled=\{generateBlocked\}/);
});

test('timetable requests use the protected solver gateway instead of management routes', () => {
  assert.match(api, /fetch\(`\/api\/timetable\$\{path\}`/);
  assert.match(api, /Authorization: `Bearer \$\{token\}`/);
  assert.doesNotMatch(api, /request\('\/timetable\/generate'/);
  assert.match(api, /Array\.isArray\(detail\)/);
  assert.match(api, /item\?\.msg \|\| 'Invalid value'/);
});
