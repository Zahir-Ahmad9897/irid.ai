import assert from 'node:assert/strict';
import test from 'node:test';
import { classStartValidation, currentClassWindow, nextClassDate } from '../src/schedule-policy.js';

test('next class chooses the nearest future weekday instead of skipping a week', () => {
  assert.equal(nextClassDate(1, '2026-01-01', true, new Date(2026, 8, 19, 12)), '2026-09-21');
});

test('next class on the same weekday advances one week', () => {
  assert.equal(nextClassDate(1, '2026-01-01', true, new Date(2026, 8, 21, 12)), '2026-09-28');
});

test('class time validation explains invalid time and missing reason', () => {
  assert.match(classStartValidation({ actualStart:'2026-09-28T13:00', actualEnd:'2026-09-28T12:00' }), /later/);
  assert.match(classStartValidation({ actualStart:'2026-09-28T12:00', actualEnd:'2026-09-28T13:00', changed:true, overrideReason:'' }), /reason/);
});

test('class camera window rejects resource-leasing conflicts before submission', () => {
  const now = '2026-09-30T08:00';
  assert.match(classStartValidation({ actualStart:'2026-09-30T08:06', actualEnd:'2026-09-30T09:00', now }), /5 minutes/);
  assert.match(classStartValidation({ actualStart:'2026-09-30T07:00', actualEnd:'2026-09-30T08:00', now }), /already ended/);
  assert.match(classStartValidation({ actualStart:'2026-09-30T07:00', actualEnd:'2026-09-30T11:01', now }), /4 hours/);
  assert.equal(classStartValidation({ actualStart:'2026-09-30T08:05', actualEnd:'2026-09-30T09:00', now }), '');
});

test('current class window preserves the timetable duration', () => {
  const result = currentClassWindow(45, new Date(2026, 8, 20, 14, 30));
  assert.equal(result.start, '2026-09-20T14:30');
  assert.equal(result.end, '2026-09-20T15:15');
});

test('current class window accepts an organization-local server clock', () => {
  const result = currentClassWindow(90, '2026-09-20T08:15');
  assert.equal(result.start, '2026-09-20T08:15');
  assert.equal(result.end, '2026-09-20T09:45');
});

test('class scheduling rejects break overlap and out-of-hours choices', () => {
  const daySettings = { dayStart: '08:00', dayEnd: '17:00', breakStart: '13:00', breakDurationMinutes: 60 };
  assert.match(classStartValidation({ actualStart:'2026-09-30T12:30', actualEnd:'2026-09-30T13:30', daySettings }), /break/);
  assert.match(classStartValidation({ actualStart:'2026-09-30T07:30', actualEnd:'2026-09-30T08:30', daySettings }), /between/);
  assert.equal(classStartValidation({ actualStart:'2026-09-30T14:00', actualEnd:'2026-09-30T15:00', daySettings }), '');
});
