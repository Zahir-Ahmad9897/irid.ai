import assert from 'node:assert/strict';
import test from 'node:test';
import { AttendanceSessionPolicyError, EDGE_DEVICE_ONLINE_WINDOW_MINUTES, assertRoomCameraReachable, attendanceReviewReason, attendanceTestingEnabled, selectAttendanceCamera, validateActiveClassWindow, validateActiveTeachingDay, validateScheduledWeekday, validateTeachingHours } from '../src/attendance-session-policy.js';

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

test('attendance testing mode is opt-in only and impossible in production (#13)', () => {
  assert.equal(attendanceTestingEnabled({}), false); // a missing NODE_ENV never implies test mode
  assert.equal(attendanceTestingEnabled({ NODE_ENV: 'development' }), false);
  assert.equal(attendanceTestingEnabled({ ATTENDANCE_TEST_MODE: 'true' }), true);
  assert.equal(attendanceTestingEnabled({ NODE_ENV: 'development', ATTENDANCE_TEST_MODE: 'TRUE' }), false);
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

test('#4 a non-browser room camera needs a recently seen edge device', () => {
  const rtsp = camera('a');
  const recent = { lastSeenAt: new Date(NOW.getTime() - 60_000) };
  const stale = { lastSeenAt: new Date(NOW.getTime() - (EDGE_DEVICE_ONLINE_WINDOW_MINUTES * 60_000 + 1000)) };
  assert.equal(assertRoomCameraReachable(rtsp, recent, NOW), true);
  assert.throws(() => assertRoomCameraReachable(rtsp, stale, NOW), /edge device is offline \(last seen 2026-09-30T07:54:59\.000Z\)\. Use your device camera/);
  assert.throws(() => assertRoomCameraReachable(rtsp, { lastSeenAt: null }, NOW), /offline \(never seen\)/);
  assert.throws(() => assertRoomCameraReachable(rtsp, null, NOW), /no paired edge device/);
  assert.equal(assertRoomCameraReachable({ id: 'b', sourceType: 'browser' }, null, NOW), true);
  assert.equal(assertRoomCameraReachable(null, null, NOW), true); // teacher device camera
});

test('#12 a class starts only on its timetabled ISO weekday', () => {
  assert.equal(validateScheduledWeekday({ entryDayOfWeek: 1, actualDayOfWeek: 1 }), true);
  assert.throws(() => validateScheduledWeekday({ entryDayOfWeek: 1, actualDayOfWeek: 3 }), /timetabled for Monday, not Wednesday/);
  assert.throws(() => validateScheduledWeekday({ entryDayOfWeek: 7, actualDayOfWeek: 6 }), AttendanceSessionPolicyError);
});

test('#8 review reasons: manual late/excused and present without a camera match need one', () => {
  const notSeen = { status: 'unresolved', evidence_status: 'not_seen', review_reason: null, reviewed_by_user_id: null };
  const seen = { status: 'present', evidence_status: 'live_match', review_reason: null, reviewed_by_user_id: null };
  const systemLate = { ...seen, status: 'late' };
  assert.equal(attendanceReviewReason({ status: 'absent' }, notSeen).reason, null);
  assert.equal(attendanceReviewReason({ status: 'present' }, notSeen).rule, 'reason_required_without_camera_match');
  assert.equal(attendanceReviewReason({ status: 'present', reason: '  ' }, { ...notSeen, evidence_status: 'face_unavailable' }).rule, 'reason_required_without_camera_match');
  assert.equal(attendanceReviewReason({ status: 'present', reason: ' Checked ID ' }, notSeen).reason, 'Checked ID');
  assert.equal(attendanceReviewReason({ status: 'late' }, seen).rule, 'reason_required_for_status');
  assert.equal(attendanceReviewReason({ status: 'excused' }, notSeen).rule, 'reason_required_for_status');
  assert.equal(attendanceReviewReason({ status: 'present' }, seen).error, undefined);
  assert.equal(attendanceReviewReason({ status: 'late' }, systemLate).error, undefined); // system-drafted late
  assert.equal(attendanceReviewReason({ status: 'excused' }, { ...notSeen, status: 'excused', review_reason: 'Medical' }).reason, 'Medical');
  assert.equal(attendanceReviewReason({ status: 'excused', reason: 'x'.repeat(501) }, notSeen).rule, 'reason_too_long');
  assert.match(attendanceReviewReason({ status: 'late' }, seen, 'Ali (21-1)').error, /Ali \(21-1\) late/);
});
