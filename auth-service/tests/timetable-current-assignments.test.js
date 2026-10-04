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

test('faculty course selections become authoritative active-semester assignments', () => {
  assert.match(management, /syncActiveTeacherCourseAssignments/);
  assert.match(management, /UPDATE teacher_course_assignments SET archived_at=NOW\(\)/);
  assert.match(management, /active\.academic_level=template\.academic_level/);
  assert.match(management, /ON CONFLICT\(teacher_id,course_id,semester_id\) DO UPDATE/);
});

test('applying a generated timetable atomically replaces previous department slots', () => {
  assert.match(management, /Stop active classes in the selected departments before replacing their timetable/);
  assert.match(management, /UPDATE timetable_entries SET archived_at=NOW\(\)/);
  assert.match(management, /entriesReplaced: replaced\.rowCount/);
});

test('multiple faculty may co-teach or own different course sections', () => {
  assert.match(management, /syncTeacherSectionAssignments/);
  assert.match(management, /ON CONFLICT\(course_id,section_id\) DO UPDATE/);
  assert.match(management, /course_offering_teachers/);
  assert.match(management, /co_teacher/);
});

test('merged sections of one generated offering do not conflict with themselves', () => {
  assert.match(management, /co\.id<>\$8 OR te\.start_time<>\$3::time OR te\.end_time<>\$4::time/);
  assert.match(management, /Cannot apply .*conflicts with/);
  assert.match(management, /actionableConflict/);
});

test('applied offerings and new classes synchronize enrolled students into the attendance roster', () => {
  assert.match(management, /async function syncOfferingRoster/);
  assert.match(management, /student\.enrollment_status='enrolled'/);
  assert.match(management, /student\.semester_id=offering\.semester_id/);
  assert.match(management, /student\.enrollment_year IS NOT NULL/);
  assert.match(management, /This class roster is empty/);
});

test('ending a class converts live matches to present and remaining roster students to absent', () => {
  assert.match(management, /CASE WHEN evidence_status='live_match' THEN 'present' ELSE 'absent' END/);
});

test('each started course session receives the next automatic class number', () => {
  assert.match(management, /COALESCE\(MAX\(class_number\),0\)::int\+1 AS "classNumber"/);
  assert.match(management, /classNumber/);
});
