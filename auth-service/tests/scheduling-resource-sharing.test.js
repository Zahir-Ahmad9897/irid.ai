import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../backend/migrations/114_scheduling_resource_requests.sql', import.meta.url), 'utf8');

test('resource requests have an audited pending approval lifecycle', () => {
  assert.match(migration, /scheduling_resource_requests/);
  assert.match(migration, /pending.*approved.*rejected.*cancelled/s);
  assert.match(migration, /scheduling_resource_requests_pending_idx/);
  assert.match(management, /router\.post\('\/academic\/resource-sharing\/requests'/);
  assert.match(management, /router\.post\('\/academic\/resource-sharing\/requests\/:requestId\/review'/);
  assert.match(management, /REQUEST_SCHEDULING_RESOURCE/);
  assert.match(management, /REVIEW_SCHEDULING_RESOURCE/);
});

test('approval activates the existing room department grant used by generation', () => {
  assert.match(management, /INSERT INTO room_department_grants/);
  assert.match(management, /revoked_at=NULL/);
  assert.match(management, /grantActive: decision === 'approved'/);
});

test('teacher catalog separates primary and secondary central courses', () => {
  assert.match(management, /"centralCourses"/);
  assert.match(management, /"primaryCourseIds"/);
  assert.match(management, /"secondaryCourseIds"/);
  assert.match(management, /Primary courses must belong to the faculty department/);
});
