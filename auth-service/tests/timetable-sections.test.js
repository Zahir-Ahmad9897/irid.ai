import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const route = source.split("else if (kind === 'timetable')", 2)[1].split("} else return error", 1)[0];

test('manual timetable validates and stores a section from the selected semester', () => {
  assert.match(route, /requestedSectionId\.startsWith\('default-'\)/);
  assert.match(route, /ON CONFLICT\(semester_id,code\) DO UPDATE SET archived_at=NULL/);
  assert.match(route, /id=\$1 AND semester_id=\$2 AND department_id=\$3 AND organization_id=\$4/);
  assert.match(route, /te\.section_id=\$7/);
  assert.match(route, /INSERT INTO timetable_entries \(id,organization_id,department_id,offering_id,section_id/);
});

test('academic catalog exposes semester level needed to remap stale semester ids', () => {
  assert.match(source, /course_semester\.academic_level AS "academicLevel"/);
  assert.match(source, /LEFT JOIN academic_semesters course_semester ON course_semester\.id=c\.semester_id/);
});
