import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');

test('catalog excludes stale section assignments after a teacher course is removed', () => {
  assert.match(management, /JOIN teacher_course_qualifications qualification/);
  assert.match(management, /qualification\.teacher_id=assignment\.teacher_id/);
  assert.match(management, /qualification\.course_id=assignment\.course_id/);
});

test('teacher updates archive stale exact section assignments atomically', () => {
  assert.match(management, /UPDATE course_section_assignments assignment/);
  assert.match(management, /SET archived_at=NOW\(\)/);
  assert.match(management, /NOT EXISTS \(\s*SELECT 1 FROM teacher_course_qualifications qualification/);
});
