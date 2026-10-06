import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../backend/migrations/120_academic_correction_requests.sql', import.meta.url), 'utf8');

test('academic corrections use a pending approval state machine', () => {
  assert.match(migration, /status TEXT NOT NULL DEFAULT 'pending'/);
  assert.match(migration, /status IN \('pending','approved','rejected'\)/);
  assert.match(migration, /one_pending_target/);
});

test('teacher requests never mutate finalized records before approval', () => {
  const createRoute = management.match(/router\.post\('\/teacher\/correction-requests'[\s\S]*?router\.get\('\/academic\/correction-requests'/)?.[0] || '';
  assert.match(createRoute, /INSERT INTO academic_correction_requests/);
  assert.doesNotMatch(createRoute, /UPDATE attendance_records/);
  assert.doesNotMatch(createRoute, /UPDATE (lab_scores|assessment_scores)/);
});

test('administrator review applies only approved corrections and records the decision', () => {
  assert.match(management, /if\(decision==='approved'\)/);
  assert.match(management, /UPDATE academic_correction_requests SET status=\$1/);
  assert.match(management, /ACADEMIC_CORRECTION_REVIEWED/);
  assert.match(management, /REVIEW_ACADEMIC_CORRECTION/);
});
