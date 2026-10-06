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

test('external timetable workspace enforces one three-hour lab session', () => {
  const workspace = validWorkspace();
  Object.assign(workspace.courses[0], { type: 'lab', sessionHours: 1.5, sessionsPerWeek: 2 });
  assert.match(validateTimetableWorkspace(workspace), /labs use one three-hour session/);
});

test('external timetable workspace rejects a break outside the teaching day', () => {
  const workspace = validWorkspace();
  workspace.daySettings.breakStart = '17:00';
  assert.match(validateTimetableWorkspace(workspace), /Day settings/);
});
