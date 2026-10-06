import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../backend/migrations/121_attendance_session_disposition.sql', import.meta.url), 'utf8');

test('attendance rejection is teacher-owned, review-only, reasoned, and audited', () => {
  assert.match(management, /router\.post\('\/teacher\/sessions\/:sessionId\/reject'/);
  assert.match(management, /cs\.state='review'/);
  assert.match(management, /t\.user_id=\$1/);
  assert.match(management, /REJECT_ATTENDANCE/);
  assert.match(management, /reason\.length<5\|\|reason\.length>2000/);
});

test('attendance deletion is teacher-owned and limited to finalized records inside 48 hours', () => {
  assert.match(management, /router\.delete\('\/teacher\/sessions\/:sessionId\/attendance'/);
  assert.match(management, /cs\.state='finalized' AND cs\.teacher_editable_until>NOW\(\)/);
  assert.match(management, /DELETE_ATTENDANCE_SESSION/);
  assert.match(management, /Only your submitted attendance can be deleted, and only during its 48-hour editing window/);
});

test('deleted sessions are hidden from teacher history while terminal disposition remains auditable', () => {
  assert.match(management, /cs\.state<>'deleted'/);
  assert.match(migration, /'rejected', 'deleted'/);
  assert.match(migration, /class_sessions_disposition_check/);
  assert.match(migration, /rejected_by_user_id IS NOT NULL/);
  assert.match(migration, /deleted_by_user_id IS NOT NULL/);
});
