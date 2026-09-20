import test from 'node:test';
import assert from 'node:assert/strict';
import { browserSecurityCameras, quickBrowserCameraInput } from '../src/lib/liveCamera.js';

test('live recognition accepts only enabled browser security cameras', () => {
  const cameras = [
    { id: 'ready', enabled: true, sourceType: 'browser', purpose: 'interior' },
    { id: 'attendance', enabled: true, sourceType: 'browser', purpose: 'attendance' },
    { id: 'managed', enabled: true, sourceType: 'rtsp', purpose: 'entrance' },
    { id: 'disabled', enabled: false, sourceType: 'browser', purpose: 'exit' },
  ];
  assert.deepEqual(browserSecurityCameras(cameras).map((camera) => camera.id), ['ready']);
});

test('quick camera setup scopes a department administrator to their only department', () => {
  const input = quickBrowserCameraInput({
    canManageOrganization: false,
    departments: [{ id: 'department-1', code: 'CSE' }],
  });
  assert.equal(input.departmentId, 'department-1');
  assert.equal(input.purpose, 'interior');
  assert.equal(input.sourceType, 'browser');
  assert.equal(input.enabled, true);
});

test('quick camera setup refuses to guess between multiple departments', () => {
  assert.equal(quickBrowserCameraInput({
    canManageOrganization: false,
    departments: [{ id: 'one' }, { id: 'two' }],
  }), null);
});
