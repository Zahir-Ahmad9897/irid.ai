import assert from 'node:assert/strict';
import test from 'node:test';
import { validateTimetableWorkspace } from '../src/timetable-workspace-policy.js';

const validWorkspace = () => ({
  departments: [{ id: 'software', code: 'SE', name: 'Software' }, { id: 'electrical', code: 'EE', name: 'Electrical' }],
  semesters: [{ id: 'se-7', departmentId: 'software', number: 7, activeWeekdays: [1, 3, 5] }],
  sections: [{ id: 'se-7-a', semesterId: 'se-7', code: 'A', studentCount: 40 }],
  courses: [{ id: 'course', departmentId: 'software', code: 'SE-401', name: 'Architecture', semesterNumber: 7, type: 'lecture', sessionHours: 1.5, sessionsPerWeek: 2 }],
  teachers: [{ id: 'teacher', name: 'Visiting Teacher', departmentId: 'electrical', schedulingType: 'secondary-capable' }],
  assignments: [{ id: 'assignment', teacherId: 'teacher', courseId: 'course', semesterId: 'se-7', sectionId: 'se-7-a', role: 'secondary' }],
  rooms: [{ id: 'room', departmentId: 'software', code: 'SE-1', name: 'Software Room 1', type: 'lecture', capacity: 40, borrowable: true }],
  daySettings: { dayStart: '08:30', dayEnd: '17:00', breakStart: '13:00', breakDurationMinutes: 60 },
});

test('external timetable workspace accepts semester-specific secondary teaching', () => {
  assert.equal(validateTimetableWorkspace(validWorkspace()), null);
});

test('external timetable workspace rejects unauthorized secondary teaching', () => {
  const workspace = validWorkspace();
  workspace.teachers[0].schedulingType = 'primary';
  assert.match(validateTimetableWorkspace(workspace), /visiting teacher/);
});

test('external timetable workspace permits offering another department course with a home teacher', () => {
  const workspace = validWorkspace();
  workspace.teachers[0] = { id: 'teacher', name: 'Home Teacher', departmentId: 'software', schedulingType: 'primary' };
  workspace.courses[0].departmentId = 'electrical';
  assert.equal(validateTimetableWorkspace(workspace), null);
});

test('external timetable workspace accepts weekend labs with custom duration and frequency', () => {
  const workspace = validWorkspace();
  Object.assign(workspace.courses[0], { type: 'lab', sessionHours: 1.5, sessionsPerWeek: 2 });
  workspace.semesters[0].activeWeekdays = [6, 7];
  assert.equal(validateTimetableWorkspace(workspace), null);
});

test('external timetable workspace rejects a break outside the teaching day', () => {
  const workspace = validWorkspace();
  workspace.daySettings.breakStart = '17:00';
  assert.match(validateTimetableWorkspace(workspace), /Day settings/);
});

// ---------------------------------------------------------------------------
// FR-TIMETABLE-002 draft persistence: autosave keeps incomplete work, the
// completeness check stays advisory until generation, and concurrent saves
// cannot silently overwrite each other.
// ---------------------------------------------------------------------------
import { readFileSync } from 'node:fs';
import { TIMETABLE_WORKSPACE_LIMITS, validateTimetableWorkspaceDraft } from '../src/timetable-workspace-policy.js';

test('draft validation accepts an incomplete workspace that the strict validator rejects', () => {
  const workspace = validWorkspace();
  workspace.departments.push({ id: 'new-department', code: '', name: '' });
  workspace.courses.push({ id: 'new-course', departmentId: '', code: '', name: '' });
  assert.equal(validateTimetableWorkspaceDraft(workspace), null);
  assert.match(validateTimetableWorkspace(workspace), /department requires a name and code/);
});

test('draft validation still rejects structurally unsafe payloads', () => {
  assert.match(validateTimetableWorkspaceDraft(null), /workspace object is required/);
  const duplicate = validWorkspace();
  duplicate.rooms.push({ ...duplicate.rooms[0] });
  assert.match(validateTimetableWorkspaceDraft(duplicate), /unique identifier/);
  const oversized = validWorkspace();
  oversized.semesters = Array.from({ length: TIMETABLE_WORKSPACE_LIMITS.semesters + 1 }, (_, index) => ({ id: `s${index}`, departmentId: 'software', number: 1, activeWeekdays: [1] }));
  assert.match(validateTimetableWorkspaceDraft(oversized), /Too many active semesters \(65\); the limit is 64/);
});

test('workspace semester limit matches the solver active-batch bound used by the gateway', () => {
  const gateway = readFileSync(new URL('../../backend/api/routers/platform_gateway.py', import.meta.url), 'utf8');
  assert.match(gateway, /"batches": \(64, "active semesters"\)/);
  assert.equal(TIMETABLE_WORKSPACE_LIMITS.semesters, 64);
});

test('workspace routes persist drafts with optimistic concurrency and advisory validation', () => {
  const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
  const route = management.slice(management.indexOf("router.put('/timetable/workspace'"), management.indexOf("router.get('/external-timetable-clients'"));
  assert.match(route, /validateTimetableWorkspaceDraft\(workspace\)/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /expectedUpdatedAt/);
  assert.match(route, /code: 'workspace_conflict'/);
  assert.match(route, /status\(409\)/);
  assert.match(route, /validation: validateTimetableWorkspace\(workspace\)/);
  assert.match(route, /ROLLBACK/);
  assert.match(route, /kept in this browser/);
  const read = management.slice(management.indexOf("router.get('/timetable/workspace'"), management.indexOf("router.put('/timetable/workspace'"));
  assert.match(read, /EMPTY_TIMETABLE_WORKSPACE/);
  assert.match(read, /could not be loaded/);
});
