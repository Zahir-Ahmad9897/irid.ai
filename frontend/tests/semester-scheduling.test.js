import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const component = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/pages/SemesterSchedulingPage.jsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const sidebar = readFileSync(new URL('../src/components/Sidebar.jsx', import.meta.url), 'utf8');

test('organization administrators have a dedicated semester scheduling page', () => {
  assert.match(app, /path="\/semester-scheduling"/);
  assert.match(app, /roles=\{\['org_admin'\]\}/);
  assert.match(sidebar, /to: '\/semester-scheduling'.*roles: \['org_admin'\]/);
  assert.match(page, /<AcademicAdministration semesterOnly \/>/);
});

test('department semester view omits the direct creation form', () => {
  assert.match(component, /\(kind !== 'semester' \|\| role === 'org_admin'\) && <form/);
  assert.match(component, /role === 'department_admin'.*Request date change/);
});

test('admin navigation places automatic timetable generation after semester scheduling', () => {
  const schedulingIndex = sidebar.indexOf("to: '/semester-scheduling'");
  const generatorIndex = sidebar.indexOf("to: '/timetable', label: 'Auto-generate timetable'", schedulingIndex);
  const administrationIndex = sidebar.indexOf("to: '/administration'", schedulingIndex);
  assert.ok(schedulingIndex >= 0);
  assert.ok(generatorIndex > schedulingIndex);
  assert.ok(administrationIndex > generatorIndex);
  assert.match(sidebar.slice(generatorIndex, administrationIndex), /roles: \['org_admin', 'department_admin'\], module: 'timetable'/);
});

test('semester scheduling supports individual and select-all department checkboxes', () => {
  assert.match(component, /function DepartmentMultiSelect/);
  assert.match(component, /Select all departments/);
  assert.match(component, /departments\.map\(\(item\) => item\.id\)/);
  assert.match(component, /Choose one, several, or all departments/);
});

test('active semester feedback enforces the fourteen-batch solver limit beside the record', () => {
  assert.match(component, /const MAX_ACTIVE_SEMESTERS = 14/);
  assert.match(component, /Deactivate another semester first/);
  assert.match(component, /semesterActionStatus\.id === semester\.id/);
});
