import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const cameraAdministration = readFileSync(new URL('../src/components/CameraAdministration.jsx', import.meta.url), 'utf8');

test('camera administration starts compact and exposes an accessible disclosure', () => {
  assert.match(cameraAdministration, /useStickyState\(false, "camera-admin-expanded"\)/);
  assert.match(cameraAdministration, /aria-expanded=\{expanded\}/);
  assert.match(cameraAdministration, /aria-controls="camera-administration-content"/);
  assert.match(cameraAdministration, /\{expanded && <div id="camera-administration-content"/);
  assert.match(cameraAdministration, /Configure camera roles, classrooms, connection adapters, and operating status/);
});
