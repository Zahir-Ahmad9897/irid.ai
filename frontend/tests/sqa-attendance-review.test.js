// SQA (independent) tests for the teacher attendance review helpers.
// Differential test: the client pre-check must agree with the server rule
// (auth-service attendance-session-policy.js) on every equivalence class.
// Tests named "SQA-DEFECT" are expected to fail on the current code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  evidenceLabel, mergeAcceptedFaces, reasonRequiredFor, reviewBlocker, MAX_ATTENDANCE_REASON_LENGTH,
} from '../src/lib/attendanceReview.js';
import { attendanceReviewReason, MAX_ATTENDANCE_REASON_LENGTH as SERVER_MAX } from '../../auth-service/src/attendance-session-policy.js';

const SERVER_STATUSES = ['unresolved', 'present', 'absent', 'late', 'excused'];
const SUBMITTABLE = ['present', 'absent', 'late', 'excused'];
const EVIDENCE = ['not_seen', 'live_match', 'uncertain', 'face_unavailable', 'manual'];
const REASONS = [undefined, '', '   ', 'ok', 'r'.repeat(500), ` ${'r'.repeat(500)} `, 'r'.repeat(501)];

test('SQA cross-layer: client reviewBlocker accepts exactly what the server accepts (all equivalence classes)', () => {
  assert.equal(MAX_ATTENDANCE_REASON_LENGTH, SERVER_MAX);
  const mismatches = [];
  for (const current of SERVER_STATUSES) for (const evidence of EVIDENCE) for (const status of SUBMITTABLE) for (const reason of REASONS) {
    // TeacherSchedulePage: unresolved is displayed as absent, originalStatus keeps the server value.
    const student = { id: 's', status, originalStatus: current, evidenceStatus: evidence, reason: reason ?? '' };
    const clientOk = reviewBlocker([student]) === null;
    const serverOk = !attendanceReviewReason({ studentId: 's', status, reason }, { status: current, evidence_status: evidence, review_reason: null }).error;
    if (clientOk !== serverOk) mismatches.push({ current, evidence, status, reason: reason?.length, clientOk, serverOk });
  }
  assert.deepEqual(mismatches, []);
});

test('SQA reasonRequiredFor: unchanged drafts need no reason; changed late/excused/uncaptured present do', () => {
  assert.equal(reasonRequiredFor({ status: 'late', originalStatus: 'late', evidenceStatus: 'live_match' }), false);
  assert.equal(reasonRequiredFor({ status: 'absent', originalStatus: 'unresolved', evidenceStatus: 'not_seen' }), false);
  assert.equal(reasonRequiredFor({ status: 'present', originalStatus: 'unresolved', evidenceStatus: 'face_unavailable' }), true);
  assert.equal(reasonRequiredFor({ status: 'present', originalStatus: 'late', evidenceStatus: 'live_match' }), false);
  assert.equal(reasonRequiredFor({ status: 'excused', originalStatus: 'present', evidenceStatus: 'live_match' }), true);
});

test('SQA-DEFECT FR-ATTEND-EVIDENCE-011: a student without face enrollment is not described as "not accepted by the camera"', () => {
  const label = evidenceLabel({ evidenceStatus: 'face_unavailable' }, () => '09:00');
  assert.match(label, /enrol/i, `label should say the student has no face enrollment, got: "${label}"`);
});

test('SQA-DEFECT mergeAcceptedFaces keys by display name: a second student with the same name is lost', () => {
  const accepted = mergeAcceptedFaces(new Map(), [
    { matched: true, name: 'Ali Khan', person_id: 'a', liveness: { status: 'live' } },
    { matched: true, name: 'Ali Khan', person_id: 'b', liveness: { status: 'live' } },
  ]);
  assert.equal(accepted.size, 2, 'two different roster students share a common name');
});

test('SQA-DEFECT stop-class message counts camera-drafted late students as "not accepted"', () => {
  // TeacherSchedulePage.jsx builds the message with status !== "present"; a
  // live-match student drafted `late` (FR-ATTEND-LATE-017) was accepted by the camera.
  const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
  const line = page.split('\n').find((text) => text.includes('not accepted (shown absent until you confirm)'));
  assert.ok(line, 'stop message not found');
  assert.doesNotMatch(line, /student\.status !== "present"\)\.length\} not accepted/,
    'late students (camera-accepted, FR-ATTEND-LATE-017) are counted as not accepted');
});
