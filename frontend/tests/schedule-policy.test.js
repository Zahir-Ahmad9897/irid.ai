import assert from 'node:assert/strict';
import test from 'node:test';
import { classStartValidation, nextClassDate } from '../src/schedule-policy.js';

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
