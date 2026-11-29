import assert from 'node:assert/strict';
import test from 'node:test';
import { AttendanceSessionPolicyError, attendanceTestingEnabled, selectAttendanceCamera, validateActiveClassWindow, validateActiveTeachingDay, validateTeachingHours } from '../src/attendance-session-policy.js';

const NOW = new Date('2026-09-30T08:00:00.000Z');
const camera = (id) => ({ id, sourceType: 'rtsp', name: `Camera ${id}` });

test('difficult start-window boundary matrix fails closed', () => {
  const cases = [
    ['invalid start', 'not-a-date', '2026-09-30T09:00:00Z', /valid/],
    ['zero duration', '2026-09-30T08:00:00Z', '2026-09-30T08:00:00Z', /later/],
    ['negative duration', '2026-09-30T09:00:00Z', '2026-09-30T08:00:00Z', /later/],
    ['six minutes early', '2026-09-30T08:06:00Z', '2026-09-30T09:00:00Z', /5 minutes/],
    ['ended exactly now', '2026-09-30T07:00:00Z', '2026-09-30T08:00:00Z', /already ended/],
    ['one millisecond over four hours', '2026-09-30T07:00:00Z', '2026-09-30T11:00:00.001Z', /4 hours/],
  ];
  for (const [label, actualStart, actualEnd, message] of cases) assert.throws(() => validateActiveClassWindow({ actualStart, actualEnd, now: NOW }), message, label);
});

test('valid boundary windows allow current and five-minute-early starts', () => {
  for (const [actualStart, actualEnd] of [
    ['2026-09-30T08:00:00Z', '2026-09-30T09:00:00Z'],
    ['2026-09-30T08:05:00Z', '2026-09-30T09:00:00Z'],
    ['2026-09-30T04:30:00Z', '2026-09-30T08:30:00Z'],
  ]) assert.doesNotThrow(() => validateActiveClassWindow({ actualStart, actualEnd, now: NOW }));
});

test('room-camera selection rejects zero and ambiguous assignments', () => {
  assert.throws(() => selectAttendanceCamera([], 'room_camera'), /no enabled/);
  assert.throws(() => selectAttendanceCamera([camera('a'), camera('b')], 'room_camera'), /multiple enabled/);
  assert.equal(selectAttendanceCamera([camera('a')], 'room_camera').id, 'a');
});

test('teacher device never inherits a room camera and unknown modes fail closed', () => {
  assert.equal(selectAttendanceCamera([camera('room')], 'teacher_device'), null);
  assert.throws(() => selectAttendanceCamera([camera('room')], 'attacker-controlled'), AttendanceSessionPolicyError);
});

test('classes start only on configured active weekdays inside the timetable period', () => {
  const base = { activeWeekdays: [1, 3, 5], actualDate: '2026-09-30', effectiveFrom: '2026-09-01', effectiveUntil: '2026-12-31' };
  assert.equal(validateActiveTeachingDay({ ...base, actualDayOfWeek: 3 }), true);
  for (const day of [2, 4, 6, 7]) assert.throws(() => validateActiveTeachingDay({ ...base, actualDayOfWeek: day }), /active teaching days/);
  assert.throws(() => validateActiveTeachingDay({ ...base, actualDayOfWeek: 1, actualDate: '2027-01-01' }), /outside/);
  assert.throws(() => validateActiveTeachingDay({ ...base, actualDayOfWeek: 1, actualDate: 'invalid' }), /outside/);
});

test('classes stay inside teaching hours and never overlap the break', () => {
  const settings = { dayStart: '08:00', dayEnd: '17:00', breakStart: '13:00', breakDurationMinutes: 60 };
  for (const [actualStartTime, actualEndTime] of [['08:00', '09:00'], ['12:00', '13:00'], ['14:00', '17:00']]) {
    assert.equal(validateTeachingHours({ ...settings, actualStartTime, actualEndTime }), true);
  }
  for (const [actualStartTime, actualEndTime] of [['07:59', '09:00'], ['12:30', '13:30'], ['13:00', '14:00'], ['16:00', '17:01']]) {
    assert.throws(() => validateTeachingHours({ ...settings, actualStartTime, actualEndTime }));
  }
});

test('attendance testing mode is convenient in development and impossible in production', () => {
  assert.equal(attendanceTestingEnabled({ NODE_ENV: 'development' }), true);
  assert.equal(attendanceTestingEnabled({ NODE_ENV: 'development', ATTENDANCE_TEST_MODE: 'false' }), false);
  assert.equal(attendanceTestingEnabled({ NODE_ENV: 'production', ATTENDANCE_TEST_MODE: 'true' }), false);
  assert.equal(attendanceTestingEnabled({ ENVIRONMENT: 'production', NODE_ENV: 'development', ATTENDANCE_TEST_MODE: 'true' }), false);
});

test('a 2,000-case deterministic adversarial sweep never accepts unsafe windows', () => {
  let seed = 0x51f15e;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let index = 0; index < 2000; index += 1) {
    const start = new Date(NOW.getTime() + Math.floor((random() * 12 - 6) * 60 * 60 * 1000));
    const end = new Date(start.getTime() + Math.floor((random() * 8 - 1) * 60 * 60 * 1000));
    const safe = end > start && start <= new Date(NOW.getTime() + 5 * 60 * 1000) && end > NOW && end - start <= 4 * 60 * 60 * 1000;
    if (safe) assert.doesNotThrow(() => validateActiveClassWindow({ actualStart: start, actualEnd: end, now: NOW }));
    else assert.throws(() => validateActiveClassWindow({ actualStart: start, actualEnd: end, now: NOW }));
  }
});
