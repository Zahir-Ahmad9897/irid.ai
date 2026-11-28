import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateWeeklyCapacity } from '../src/timetable-capacity.js';

const base = {
  departments: [
    { id: 'software', name: 'Software Engineering' },
    { id: 'computer', name: 'Computer Science' },
  ],
  sections: [
    { id: 'a', semesterId: 'semester', implicit: false },
    { id: 'b', semesterId: 'semester', implicit: false },
    { id: 'c', semesterId: 'semester', implicit: false },
  ],
  courses: [{
    id: 'lab-course', departmentId: 'software', activeSemesterId: 'semester',
    deliveryType: 'lab', sessionHours: 3, sessionsPerWeek: 5,
  }],
  rooms: [
    { id: 'home-lab', departmentId: 'software', roomType: 'lab' },
    { id: 'foreign-lab', departmentId: 'computer', roomType: 'lab', allowedDepartmentIds: [] },
  ],
  dayStart: '08:00', breakStart: '13:00', breakEnd: '14:00', dayEnd: '17:00',
};

test('organization capacity uses home hours first and borrows the remainder', () => {
  const rows = calculateWeeklyCapacity({ ...base, organizationAdmin: true });
  const lab = rows.find((row) => row.departmentId === 'software' && row.type === 'lab');

  assert.equal(lab.required, 45);
  assert.equal(lab.home, 30);
  assert.equal(lab.borrowedAvailable, 30);
  assert.equal(lab.borrowedNeeded, 15);
  assert.equal(lab.shortage, 0);
});

test('room capacity remains five days even when the owning semester uses fewer days', () => {
  const rows = calculateWeeklyCapacity({
    ...base,
    organizationAdmin: true,
    // Semester active days intentionally do not reduce the room calendar.
    courses: [{ ...base.courses[0], activeWeekdays: [1, 2, 3, 4] }],
  });
  const lab = rows.find((row) => row.departmentId === 'software' && row.type === 'lab');

  assert.equal(lab.home, 30);
  assert.equal(lab.total, 60);
});

test('department administrators only count explicitly shared foreign capacity', () => {
  const rows = calculateWeeklyCapacity({ ...base, organizationAdmin: false });
  const lab = rows.find((row) => row.departmentId === 'software' && row.type === 'lab');

  assert.equal(lab.total, 30);
  assert.equal(lab.shortage, 15);
});
