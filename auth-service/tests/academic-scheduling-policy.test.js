import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ACTIVE_SEMESTERS, canActivateSemester, canManageAcademicScheduling, canScheduleSemester, semesterTypeForLevel, validateCourseCustomization } from '../src/academic-scheduling-policy.js';

test('entitled organization and department administrators manage academic scheduling', () => {
  assert.equal(canManageAcademicScheduling({ role: 'department_admin', attendanceEnabled: true }), true);
  assert.equal(canManageAcademicScheduling({ role: 'department_admin', attendanceEnabled: false }), false);
  assert.equal(canManageAcademicScheduling({ role: 'department_admin', timetableEnabled: true }), true);
  assert.equal(canManageAcademicScheduling({ role: 'org_admin', attendanceEnabled: true }), true);
  assert.equal(canManageAcademicScheduling({ role: 'owner', attendanceEnabled: true }), true);
  assert.equal(canManageAcademicScheduling(null), false);
});

test('only an entitled organization administrator can schedule semesters for its organization', () => {
  assert.equal(canScheduleSemester({ role: 'org_admin', attendanceEnabled: true, organizationId: 'org-1' }, 'org-1'), true);
  assert.equal(canScheduleSemester({ role: 'owner', attendanceEnabled: true, organizationId: 'org-1' }, 'org-1'), true);
  assert.equal(canScheduleSemester({ role: 'department_admin', attendanceEnabled: true, organizationId: 'org-1' }, 'org-1'), false);
  assert.equal(canScheduleSemester({ role: 'org_admin', attendanceEnabled: false, organizationId: 'org-1' }, 'org-1'), false);
  assert.equal(canScheduleSemester({ role: 'org_admin', attendanceEnabled: true, organizationId: 'org-2' }, 'org-1'), false);
});

test('odd academic levels are fall and even levels are spring', () => {
  assert.equal(semesterTypeForLevel(1), 'fall');
  assert.equal(semesterTypeForLevel(7), 'fall');
  assert.equal(semesterTypeForLevel(2), 'spring');
  assert.equal(semesterTypeForLevel(8), 'spring');
  assert.equal(semesterTypeForLevel(9), 'fall');
  assert.equal(semesterTypeForLevel(14), 'spring');
  assert.equal(semesterTypeForLevel(0), null);
  assert.equal(semesterTypeForLevel(15), null);
});

test('semester activation stops at fourteen active timetable batches', () => {
  assert.equal(MAX_ACTIVE_SEMESTERS, 14);
  assert.equal(canActivateSemester(13, false, true), true);
  assert.equal(canActivateSemester(14, false, true), false);
  assert.equal(canActivateSemester(14, true, true), true);
  assert.equal(canActivateSemester(14, true, false), true);
});

test('department course customizations normalize valid fields and reject unsafe values', () => {
  assert.deepEqual(validateCourseCustomization({ code: ' eng-101 ', title: ' Technical English ', deliveryType: 'lecture', creditHours: '3' }), {
    value: { code: 'ENG-101', title: 'Technical English', deliveryType: 'lecture', schedulingMode: 'timetabled', creditHours: 3, sessionHours: 1.5, sessionsPerWeek: 2 },
  });
  assert.deepEqual(validateCourseCustomization({ code: 'ENG-101', title: 'English Lab', deliveryType: 'lab', creditHours: 4 }).value, {
    code: 'ENG-101', title: 'English Lab', deliveryType: 'lab', schedulingMode: 'timetabled', creditHours: 1, sessionHours: 3, sessionsPerWeek: 1,
  });
  assert.equal(validateCourseCustomization({ code: 'FYP-401', title: 'General Project', deliveryType: 'lecture', schedulingMode: 'supervised', creditHours: 3 }).value.schedulingMode, 'supervised');
  assert.equal(validateCourseCustomization({ code: 'ENG-101', title: 'English', deliveryType: 'lecture', creditHours: 2, sessionHours: 1, sessionsPerWeek: 2 }).value.sessionsPerWeek, 2);
  assert.match(validateCourseCustomization({ code: '!', title: 'English', deliveryType: 'lecture', creditHours: 3 }).error, /Course code/);
  assert.match(validateCourseCustomization({ code: 'ENG-101', title: '', deliveryType: 'lecture', creditHours: 3 }).error, /Course name/);
  assert.match(validateCourseCustomization({ code: 'ENG-101', title: 'English', deliveryType: 'lecture', creditHours: 0 }).error, /Credit hours/);
  assert.match(validateCourseCustomization({ code: 'ENG-101', title: 'English', deliveryType: 'lecture', creditHours: 3, sessionHours: 1.25 }).error, /Session hours/);
});
