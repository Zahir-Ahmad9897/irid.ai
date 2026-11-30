import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reviewAttendanceMessage } from '../src/lib/edgeEvents.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('FR-ATTEND-EDGE-010: a reassign that marked attendance says so, and that the teacher can change it', () => {
  const text = reviewAttendanceMessage({ marked: true, status: 'present' }, 'Ayesha');
  assert.match(text, /^Ayesha was marked present/);
  assert.match(text, /teacher can still change it/);
});

test('each refusal reason is explained in words; nothing to say when no class was involved', () => {
  for (const reason of ['spoof_suspected', 'not_a_review_event', 'session_closed', 'not_on_roster', 'already_recorded']) {
    assert.match(reviewAttendanceMessage({ marked: false, reason }), /Attendance was not (marked|changed)/, reason);
  }
  assert.equal(reviewAttendanceMessage({ marked: false, reason: 'no_attendance_session' }), '');
  assert.equal(reviewAttendanceMessage({ marked: false, reason: 'no_person_named' }), '');
  assert.equal(reviewAttendanceMessage(undefined), '');
});

test('the review queue shows the attendance outcome visibly and announces it', () => {
  const source = read('../src/components/edge/EdgeReviewQueue.jsx');
  assert.match(source, /reviewAttendanceMessage\(updated\?\.attendance, identity\?\.name\)/);
  assert.match(source, /<Feedback tone=\{attendanceNotice\.tone\}>\{attendanceNotice\.text\}<\/Feedback>/);
  assert.match(source, /setAnnouncement\(\[.*attendanceText\]/);
});
