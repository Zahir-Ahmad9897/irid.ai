// FR-ATTEND-LIFECYCLE-003 review presentation: honest similarity wording,
// four attendance statuses, required reasons and a "needs decision" view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ATTENDANCE_STATUSES, evidenceLabel, formatSimilarity, mergeAcceptedFaces, reviewBlocker, reviewSummary,
} from '../src/lib/attendanceReview.js';

const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/components/AttendanceWebcamPanel.jsx', import.meta.url), 'utf8');
const time = () => '09:12';

test('similarity is a two-decimal score, never a percentage', () => {
  assert.equal(formatSimilarity(0.6234), '0.62');
  assert.equal(formatSimilarity(undefined), null);
  assert.equal(formatSimilarity(Number.NaN), null);
  assert.doesNotMatch(panel, /similarity \* 100/);
  assert.doesNotMatch(panel, /% similarity/);
});

test('evidence labels describe camera acceptance in plain language', () => {
  assert.equal(evidenceLabel({ evidenceStatus: 'live_match', firstSeenAt: 'x', bestSimilarity: 0.71 }, time),
    'Accepted live match · first seen 09:12 · best similarity 0.71');
  assert.match(evidenceLabel({ evidenceStatus: 'not_seen' }, time), /needs your decision/);
  assert.equal(evidenceLabel({ evidenceStatus: 'manual' }, time), 'Set manually by a reviewer');
});

test('summary counts every status and the students needing a decision', () => {
  const summary = reviewSummary([
    { status: 'present', evidenceStatus: 'live_match' }, { status: 'absent', evidenceStatus: 'not_seen' },
    { status: 'late', evidenceStatus: 'not_seen', reason: 'Bus' }, { status: 'excused', evidenceStatus: 'manual', reason: 'Medical' },
  ]);
  assert.deepEqual(summary, { total: 4, present: 1, late: 1, absent: 1, excused: 1, needsDecision: 3 });
});

test('late and excused require a reason; unknown statuses and empty rosters are blocked', () => {
  assert.equal(reviewBlocker([{ status: 'present', originalStatus: 'present', evidenceStatus: 'live_match' }, { status: 'absent', originalStatus: 'unresolved' }]), null);
  assert.match(reviewBlocker([{ status: 'late', originalStatus: 'unresolved', reason: '  ' }]), /reason for 1 student\(s\) you marked late, excused, or present without a camera match/);
  assert.equal(reviewBlocker([{ status: 'excused', originalStatus: 'unresolved', reason: 'Medical note' }]), null);
  // FR-ATTEND-OVERRIDE-008: same rule as the server.
  assert.equal(reviewBlocker([{ status: 'late', originalStatus: 'late', evidenceStatus: 'live_match' }]), null, 'system-drafted late needs no reason');
  assert.match(reviewBlocker([{ status: 'present', originalStatus: 'unresolved', evidenceStatus: 'not_seen' }]), /present without a camera match/);
  assert.match(reviewBlocker([{ status: 'present', originalStatus: 'unresolved', evidenceStatus: 'face_unavailable', reason: '' }]), /reason/);
  assert.equal(reviewBlocker([{ status: 'present', originalStatus: 'late', evidenceStatus: 'live_match' }]), null, 'camera match needs no reason for present');
  assert.match(reviewBlocker([{ status: 'excused', originalStatus: 'unresolved', reason: 'x'.repeat(501) }]), /500 characters or fewer/);
  assert.match(reviewBlocker([{ status: 'unresolved' }]), /Choose an attendance status/);
  assert.match(reviewBlocker([]), /empty/);
  assert.deepEqual(ATTENDANCE_STATUSES.map((option) => option.value), ['present', 'late', 'absent', 'excused']);
});

test('accepted-so-far list keeps only live roster matches, once each', () => {
  const live = { status: 'live' };
  let accepted = mergeAcceptedFaces(new Map(), [
    { matched: true, name: 'Ayesha', liveness: live },
    { matched: true, name: 'Bilal', liveness: { status: 'spoof' } },
    { matched: false, name: 'Unknown', liveness: live },
  ]);
  const firstSeen = accepted.get('Ayesha');
  accepted = mergeAcceptedFaces(accepted, [{ matched: true, name: 'Ayesha', liveness: live }]);
  assert.deepEqual([...accepted.keys()], ['Ayesha']);
  assert.equal(accepted.get('Ayesha'), firstSeen);
});

test('review UI: radio group per student, labelled reasons, filter, and stop confirmation', () => {
  assert.match(page, /type="radio" className="sr-only" name=\{`attendance-\$\{student\.id\}`\}/);
  assert.match(page, /<legend className="sr-only">Attendance for \{student\.name\}<\/legend>/);
  assert.match(page, /htmlFor=\{`attendance-reason-\$\{student\.id\}`\}/);
  assert.match(page, /aria-invalid=\{reasonMissing \|\| undefined\}/);
  assert.match(page, /Show only students needing a decision/);
  assert.match(page, /window\.confirm\(`Stop \$\{entry\.courseCode\} now\?/);
  assert.match(page, /const blocker = reviewBlocker\(review\.students\)/);
  assert.match(page, /activeEndsAt: result\.actualEnd/);
});

test('live panel shows capture state, end countdown and accepted students', () => {
  assert.match(panel, /Paused — tab hidden/);
  assert.match(panel, /min left/);
  assert.match(panel, /Accepted so far/);
  assert.match(panel, /visibilitychange/);
});
