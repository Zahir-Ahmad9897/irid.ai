// FR-ATTEND-RECOG-002: the live capture loop stops when the class is over,
// backs off on transient failures and never captures in a hidden tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_BACKOFF_MS, isTerminalCaptureError, msUntilClassEnd, nextBackoffMs, shouldCapture,
} from '../src/lib/attendanceCapture.js';

const panel = readFileSync(new URL('../src/components/AttendanceWebcamPanel.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api.js', import.meta.url), 'utf8');
const schedule = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');

test('class-ended and access errors stop capture; transient errors do not', () => {
  for (const status of [401, 403, 404, 409]) assert.equal(isTerminalCaptureError({ status }), true);
  for (const status of [undefined, 400, 413, 429, 500, 503]) assert.equal(isTerminalCaptureError({ status }), false);
  assert.equal(isTerminalCaptureError(new Error('network')), false);
});

test('backoff grows exponentially and is bounded', () => {
  const delays = []; let delay = 0;
  for (let index = 0; index < 8; index += 1) { delay = nextBackoffMs(delay); delays.push(delay); }
  assert.deepEqual(delays.slice(0, 4), [2000, 4000, 8000, MAX_BACKOFF_MS]);
  assert.ok(delays.every((value) => value <= MAX_BACKOFF_MS));
});

test('frames are skipped while hidden, busy or backing off', () => {
  const ready = { hidden: false, now: 10, backoffUntil: 0, busy: false };
  assert.equal(shouldCapture(ready), true);
  assert.equal(shouldCapture({ ...ready, hidden: true }), false);
  assert.equal(shouldCapture({ ...ready, busy: true }), false);
  assert.equal(shouldCapture({ ...ready, backoffUntil: 11 }), false);
});

test('class end countdown handles past, future and invalid times', () => {
  assert.equal(msUntilClassEnd(null), null);
  assert.equal(msUntilClassEnd('not a date'), null);
  assert.equal(msUntilClassEnd('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:01:00Z')), 0);
  assert.equal(msUntilClassEnd('2026-01-01T00:01:00Z', Date.parse('2026-01-01T00:00:00Z')), 60_000);
});

test('panel wiring: terminal errors release the camera and the end time is passed in', () => {
  assert.match(panel, /isTerminalCaptureError\(cause\)\) \{ cancelled = true; clearInterval\(timer\); endCapture\(cause\.message\)/);
  assert.match(panel, /const endCapture = \(message\) => \{ setEnded\(message\); setFaces\(\[\]\); stop\(\); \}/);
  assert.match(panel, /shouldCapture\(\{ hidden: document\.hidden/);
  assert.match(schedule, /endsAt=\{endsAt\}/);
  assert.match(schedule, /const endsAt = location\.state\?\.endsAt \|\| entry\?\.activeEndsAt/);
  assert.match(api, /failure\.status = res\.status/);
});

test('review draft shows camera-unaccepted students as absent for explicit confirmation', () => {
  assert.match(schedule, /status: student\.status === "unresolved" \? "absent" : student\.status/);
});

test('FR-ATTEND-MATCH-002: a registered student of another class is labelled, never named or marked', () => {
  assert.match(panel, /face\.roster_status === 'not_in_class' \? 'Registered student — not in this class'/);
  assert.match(panel, /Not marked; the name is not shown\./);
  const overlay = readFileSync(new URL('../src/components/BoundingBoxOverlay.jsx', import.meta.url), 'utf8');
  assert.match(overlay, /face\.roster_status === 'not_in_class'\) statusText = 'NOT IN THIS CLASS'/);
});
