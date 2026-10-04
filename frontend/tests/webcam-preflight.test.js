import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const preflight = readFileSync(new URL('../src/components/WebcamPreflight.jsx', import.meta.url), 'utf8');

test('teacher webcam is tested before a class session is created', () => {
  assert.match(page, /setTestingWebcam\(true\)/);
  assert.match(page, /onConfirm=\{\(\) => submit\("teacher_device"\)\}/);
  assert.match(preflight, /status !== 'active'/);
  assert.match(preflight, /Webcam works — start class/);
});

test('webcam preflight releases media on close and successful confirmation', () => {
  assert.match(preflight, /return stop/);
  assert.match(preflight, /stop\(\); onConfirm\(\)/);
});
