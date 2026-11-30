// FR-ATTEND-EDGE-REVIEW-001: room-camera sightings the camera could not accept
// reach the teacher as text, and reviewer-confirmed evidence is labelled as such.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  acceptedByCamera, evidenceLabel, fetchCameraSightings, reviewSummary, reviewerConfirmed, sightingLabel, sightingsSummary,
} from '../src/lib/attendanceReview.js';

const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const time = () => '09:12';

test('reviewer-confirmed camera evidence is named, not shown as an automatic match', () => {
  const student = { evidenceStatus: 'uncertain', firstSeenAt: 'x', status: 'present' };
  assert.equal(reviewerConfirmed(student), true);
  assert.equal(acceptedByCamera(student), false);
  assert.equal(evidenceLabel(student, time),
    'Camera saw a possible match — confirmed by a reviewer · seen 09:12. Check before you submit.');
  assert.equal(reviewSummary([student]).needsDecision, 1);
});

test('unaccepted students mention pending camera sightings instead of a flat rejection', () => {
  assert.match(evidenceLabel({ evidenceStatus: 'not_seen' }, time, { pendingSightings: 2 }), /possible matches that need review/);
  assert.match(evidenceLabel({ evidenceStatus: 'not_seen' }, time), /Not accepted by the camera/);
  assert.match(evidenceLabel({ evidenceStatus: 'live_match' }, time, { pendingSightings: 2 }), /^Accepted live match/);
});

test('sightings are described in words, spoof never counted', () => {
  assert.equal(sightingLabel({ outcome: 'review', captured_at: 'x' }, time), 'Possible match — needs review · person not identified · 09:12');
  assert.equal(sightingLabel({ outcome: 'review', candidate_name: 'Ayesha', captured_at: 'x' }, time),
    'Possible match — needs review · possibly Ayesha (not confirmed) · 09:12');
  assert.equal(sightingLabel({ outcome: 'spoof_suspected', display_name: 'Ayesha', captured_at: 'x' }, time),
    'Spoof suspected — not counted · Ayesha · 09:12');
  assert.equal(sightingsSummary({ possible_matches: 0, spoof_suspected: 0 }), '');
  const summary = sightingsSummary({ possible_matches: 1, spoof_suspected: 2 });
  assert.match(summary, /1 possible match awaiting a security reviewer/);
  assert.match(summary, /2 spoof-suspected sightings \(never counted as present\)/);
});

test('sightings fetch uses the bearer token, no cookies, and the teacher route', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ sightings: [] }) };
  };
  const data = await fetchCameraSightings('s 1', { apiUrl: '/api', getToken: async () => 'tok', fetchImpl });
  assert.deepEqual(data, { sightings: [] });
  assert.equal(calls[0].url, '/api/attendance/sessions/s%201/camera-sightings');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].options.credentials, 'omit');
  const failing = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(fetchCameraSightings('s1', { apiUrl: '', getToken: async () => 't', fetchImpl: failing }),
    (error) => error.status === 503 && /Attendance review still works/.test(error.message));
});

test('review screen renders sightings as a labelled list with text, not color only', () => {
  assert.match(page, /aria-labelledby="camera-sightings-title"/);
  assert.match(page, /Camera sightings needing review/);
  assert.match(page, /aria-label="Pending room-camera sightings"/);
  assert.match(page, /\{sightingLabel\(sighting\)\}/);
  assert.match(page, /evidenceLabel\(student, undefined, \{ pendingSightings \}\)/);
  assert.match(page, /controller\.abort\(\)/);
});
