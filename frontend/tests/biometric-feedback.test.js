import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const feedback = readFileSync(new URL('../src/components/BiometricFeedback.jsx', import.meta.url), 'utf8');
const recognize = readFileSync(new URL('../src/pages/RecognizePage.jsx', import.meta.url), 'utf8');
const live = readFileSync(new URL('../src/pages/LivePage.jsx', import.meta.url), 'utf8');
const attendance = readFileSync(new URL('../src/components/AttendanceWebcamPanel.jsx', import.meta.url), 'utf8');
const overlay = readFileSync(new URL('../src/components/BoundingBoxOverlay.jsx', import.meta.url), 'utf8');

test('image recognition exposes an accessible processing and recovery state', () => {
  assert.match(recognize, /aria-busy=\{loading\}/);
  assert.match(recognize, /<RecognitionProgress/);
  assert.match(recognize, /<BiometricRecoveryPanel/);
  assert.match(feedback, /Detecting, aligning, and comparing biometric features/);
});

test('live and attendance workflows show temporal liveness evidence', () => {
  assert.match(live, /<TemporalLivenessIndicator/);
  assert.match(attendance, /<TemporalLivenessIndicator/);
  assert.match(feedback, /frames_evaluated/);
  assert.match(feedback, /<progress/);
});

test('camera feedback is keyboard and screen-reader accessible', () => {
  assert.match(attendance, /event\.key === 'Escape'/);
  assert.match(overlay, /role="img"/);
  assert.match(overlay, /aria-label=\{accessibleSummary\}/);
});

test('the UI does not expose a tenant-controlled similarity slider', () => {
  assert.doesNotMatch(recognize, /type="range"/);
  assert.match(recognize, /server's calibrated security policy/);
});
