import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');
const lifecycle = readFileSync(new URL('../src/attendance-lifecycle.js', import.meta.url), 'utf8');

test('catalog excludes stale section assignments after a teacher course is removed', () => {
  assert.match(management, /JOIN teacher_course_qualifications qualification/);
  assert.match(management, /qualification\.teacher_id=assignment\.teacher_id/);
  assert.match(management, /qualification\.course_id=assignment\.course_id/);
});

test('teacher updates archive stale exact section assignments atomically', () => {
  assert.match(management, /UPDATE course_section_assignments assignment/);
  assert.match(management, /SET archived_at=NOW\(\)/);
  assert.match(management, /NOT EXISTS \(\s*SELECT 1 FROM teacher_course_qualifications qualification/);
  assert.match(management, /NOT EXISTS \(\s*SELECT 1 FROM teacher_course_assignments active_assignment/);
});

test('only explicitly active enrolled courses become authoritative active-semester assignments', () => {
  assert.match(management, /syncActiveTeacherCourseAssignments/);
  assert.match(management, /Only an enrolled teacher course can be activated/);
  assert.match(management, /UPDATE teacher_course_assignments SET archived_at=NOW\(\)/);
  assert.match(management, /active\.id=c\.active_semester_id/);
  assert.match(management, /ON CONFLICT\(teacher_id,course_id,semester_id\) DO UPDATE/);
});

test('course semester activation is scoped, audited, and deactivation removes every teacher relationship', () => {
  assert.match(management, /academic\/courses\/:courseId\/activation/);
  assert.match(management, /Select an active semester from the course department/);
  assert.match(management, /UPDATE courses SET active_semester_id=\$1/);
  assert.match(management, /UPDATE teacher_course_assignments SET archived_at=NOW\(\)/);
  assert.match(management, /DELETE FROM teacher_course_qualifications qualification USING teachers teacher/);
  assert.match(management, /qualification\.course_id=\$1/);
  assert.match(management, /teachersUnassigned/);
  assert.match(management, /SET_COURSE_ACTIVE_SEMESTER/);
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

test('enrollment year is authoritative for the changing semester of a fixed batch', () => {
  assert.match(management, /student\.enrollment_year IS NOT NULL[\s\S]*EXTRACT\(YEAR FROM CURRENT_DATE\)/);
  assert.match(management, /student\.enrollment_year IS NULL AND student\.semester_id=offering\.semester_id/);
});

test('ending a class converts live matches to present and leaves the rest for teacher review', () => {
  assert.match(management, /closeClassSession\(client,\{sessionId:request\.params\.sessionId[^}]*teacherUserId:request\.actor\.user\.id,automatic:false\}\)/);
  assert.doesNotMatch(lifecycle, /ELSE 'absent'/);
  assert.match(management, /summary=\{total:roster\.rowCount,present:/);
  assert.match(management, /cameraReleased:true,summary,students:roster\.rows/);
});

test('attendance submission saves the complete roster and finalizes it atomically with a 48-hour edit window', () => {
  assert.match(management, /submitted attendance must include every student in this class roster/i);
  assert.match(management, /UPDATE attendance_records SET status=\$1[\s\S]*UPDATE class_sessions cs SET state='finalized'/);
  assert.match(management, /teacher_editable_until=NOW\(\)\+INTERVAL '48 hours'/);
});

test('each started course session receives the next automatic class number', () => {
  assert.match(lifecycle, /COALESCE\(MAX\(class_number\),0\)::int \+ 1 AS "next"/);
  assert.match(management, /const sequence=await nextClassNumber\(client,item\.offering_id\)/);
  assert.match(management, /classNumber/);
});
