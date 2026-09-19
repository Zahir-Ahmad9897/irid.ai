import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraAdapterState, cameraProcessingProfile, cameraPurposeAllows, validateCameraInput } from '../src/camera-policy.js';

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

test('camera purpose selects the immutable processing profile', () => {
  assert.equal(cameraProcessingProfile('attendance'), 'scrfd_minifasnet');
  assert.equal(cameraProcessingProfile('entrance'), 'scrfd_security');
});

test('browser cameras are immediately testable but managed adapters await a worker', () => {
  assert.equal(cameraAdapterState('browser'), 'ready');
  assert.equal(cameraAdapterState('rtsp'), 'configured');
});

test('HTTP and SDK adapters validate their required connection metadata', () => {
  assert.match(validateCameraInput({name:'Hall',location:'A',purpose:'interior',sourceType:'http',connectionUrl:'rtsp://bad'}), /HTTP cameras/);
  assert.match(validateCameraInput({name:'Lab',location:'B',purpose:'attendance',departmentId:'d',roomId:'r',sourceType:'sdk'}), /provider and device/);
});
