import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');

test('expired active classes automatically enter review without finalizing attendance', () => {
  assert.match(management, /transitionExpiredTeacherSessions/);
  assert.match(management, /cs\.state='active' AND cs\.actual_end<=NOW\(\)/);
  assert.match(management, /SET state='review'/);
  assert.match(management, /CASE WHEN evidence_status='live_match' THEN 'present' ELSE 'absent' END/);
  assert.match(management, /AUTO_END_CLASS/);
  assert.doesNotMatch(management.match(/async function transitionExpiredTeacherSessions[\s\S]*?\n\}/)?.[0] || '', /state='finalized'/);
});
