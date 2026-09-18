import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraPurposeAllows, validateCameraInput } from '../src/camera-policy.js';

test('security cameras never satisfy attendance operations', () => {
  for (const purpose of ['entrance', 'interior', 'exit']) assert.equal(cameraPurposeAllows(purpose, 'attendance'), false);
});

test('attendance cameras never satisfy security operations', () => {
  assert.equal(cameraPurposeAllows('attendance', 'security'), false);
  assert.equal(cameraPurposeAllows('entrance', 'security'), true);
});

test('attendance camera requires department and room', () => {
  assert.match(validateCameraInput({name:'Class',location:'A',purpose:'attendance',sourceType:'browser'}), /department and room/);
});

test('RTSP source requires RTSP protocol', () => {
  assert.match(validateCameraInput({name:'Gate',location:'Gate',purpose:'entrance',sourceType:'rtsp',connectionUrl:'https://example.test'}), /rtsp/);
});
