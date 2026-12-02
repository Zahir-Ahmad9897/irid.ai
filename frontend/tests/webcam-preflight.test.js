import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const preflight = readFileSync(new URL('../src/components/WebcamPreflight.jsx', import.meta.url), 'utf8');

test('teacher webcam is tested before a class session is created', () => {
  assert.match(page, /setTestingWebcam\(true\)/);
  // The preview closes before the start request, so a refusal is not shown as a webcam fault.
  assert.match(page, /onConfirm=\{\(\) => \{ setTestingWebcam\(false\); submit\("teacher_device"\); \}\}/);
  assert.match(preflight, /status !== 'active'/);
  assert.match(preflight, /Webcam works — start class/);
});

test('webcam preflight releases media on close and successful confirmation', () => {
  assert.match(preflight, /return stop/);
  assert.match(preflight, /stop\(\); onConfirm\(\)/);
});

test('webcam failures explain the cause instead of a bare "could not start"', async () => {
  const { cameraErrorMessage } = await import('../src/hooks/useCamera.js');
  assert.match(cameraErrorMessage({ name: 'NotReadableError', message: '' }), /busy or blocked.*Close other apps/);
  assert.match(cameraErrorMessage({ name: 'OverconstrainedError' }), /another camera/);
  assert.match(cameraErrorMessage({ name: 'AbortError' }), /Retry/);
  assert.match(cameraErrorMessage({}), /no other app is using it/);
});

test('Retry webcam does not pass the click event as a camera id', () => {
  const preflight = readFileSync(new URL('../src/components/WebcamPreflight.jsx', import.meta.url), 'utf8');
  const hook = readFileSync(new URL('../src/hooks/useCamera.js', import.meta.url), 'utf8');
  assert.doesNotMatch(preflight, /onClick=\{start\}/);
  assert.match(preflight, /onClick=\{\(\) => start\(\)\}/);
  assert.match(hook, /typeof requestedDeviceId === 'string'/);
});
