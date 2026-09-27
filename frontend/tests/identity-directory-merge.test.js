import test from 'node:test';
import assert from 'node:assert/strict';
import { combineIdentityDirectory } from '../src/lib/identityDirectory.js';

test('registered scheduling faculty appear without being presented as biometrically enrolled', () => {
  const result = combineIdentityDirectory([], [{
    personId: 'person-1', name: 'Dr Ada', departmentName: 'Computing', departmentCode: 'CS',
  }]);

  assert.equal(result.length, 1);
  assert.equal(result[0].person_type, 'faculty');
  assert.equal(result[0].biometric_enrolled, false);
  assert.equal(result[0].department, 'Computing');
});

test('faculty already represented by an active biometric identity are not duplicated', () => {
  const result = combineIdentityDirectory(
    [{ id: 'bio-1', person_id: 'person-1', name: 'Dr Ada', person_type: 'faculty' }],
    [{ personId: 'person-1', name: 'Dr Ada', departmentName: 'Computing' }],
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'bio-1');
  assert.equal(result[0].biometric_enrolled, true);
});

test('newest enrolled and scheduling-only faculty are displayed first', () => {
  const result = combineIdentityDirectory(
    [{ id: 'bio-1', name: 'Older enrollment', enrolled_at: '2026-01-01T00:00:00Z' }],
    [{ personId: 'person-2', name: 'Newer faculty', createdAt: '2026-02-01T00:00:00Z' }],
  );
  assert.deepEqual(result.map((item) => item.name), ['Newer faculty', 'Older enrollment']);
});
