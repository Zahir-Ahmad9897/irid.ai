import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const lifecycle = readFileSync(new URL('../src/attendance-lifecycle.js', import.meta.url), 'utf8');

test('expired active classes automatically enter review without finalizing attendance', () => {
  assert.match(management, /transitionExpiredTeacherSessions/);
  // Behaviour is verified on PostgreSQL in attendance-lifecycle.integration.test.js.
  assert.match(management, /expireFinishedSessions\(client, \{ organizationId, teacherId: teacher\.id \}\)/);
  assert.match(lifecycle, /state='active' AND actual_end <= NOW\(\)/);
  assert.match(lifecycle, /SET state='review'/);
  assert.match(lifecycle, /SET status='present'[\s\S]*evidence_status='live_match' AND status='unresolved'/);
  assert.doesNotMatch(lifecycle, /ELSE 'absent'/);
  assert.match(lifecycle, /AUTO_END_CLASS/);
  assert.doesNotMatch(management.match(/async function transitionExpiredTeacherSessions[\s\S]*?\n\}/)?.[0] || '', /state='finalized'/);
});
