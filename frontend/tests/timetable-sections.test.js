import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const administration = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const timetableProduct = readFileSync(new URL('../src/pages/TimetableProductPage.jsx', import.meta.url), 'utf8');
const manualWorkspace = readFileSync(new URL('../src/components/ManualTimetableWorkspace.jsx', import.meta.url), 'utf8');

test('manual timetable sections are filtered by the selected semester', () => {
  assert.match(administration, /section\.semesterId === form\.semesterId/);
  assert.match(administration, /label="Section"[^>]+items=\{timetableSections\}/);
  assert.match(administration, /section\.semesterId === semesterId && section\.code === 'A'/);
  assert.match(administration, /semesterId, sectionId: defaultSection\?\.id \|\| ''/);
});

test('automatic timetable payload includes sections from the academic catalog', () => {
  assert.match(generator, /sections: \(catalog\.sections \|\| \[\]\)\.filter\(\(section\) => !section\.implicit\)\.map/);
  assert.match(generator, /batch_id: section\.semesterId/);
});

test('generated timetable exposes a section-aware Excel export', () => {
  assert.match(generator, /generatedRows\.length > 0/);
  assert.match(generator, /'admin', 'Admin Excel'/);
  assert.match(generator, /'student', 'Student Excel'/);
  assert.match(generator, /await exportTimetable\(audience === 'student' \? studentTimetableRows\(generatedRows\) : generatedRows, audience\)/);
  assert.match(generator, /\['Department', 'Semester', 'Section', 'Day', 'Start', 'End', 'Course', 'Teacher', 'Room', 'Room type'\]/);
  assert.match(generator, /link\.download = `ssms-timetable-/);
});

test('result and Excel use a weekday by time-slot timetable grid', () => {
  assert.match(generator, /function WeeklyTimetableGrid/);
  assert.match(generator, /gridSlots/);
  assert.match(generator, /<WeeklyTimetableGrid rows=\{viewAudience === 'student' \? studentTimetableRows\(generatedRows\) : generatedRows\}/);
  assert.match(generator, /workbook\.addWorksheet\('Weekly timetable'/);
  assert.match(generator, /sheet\.mergeCells\(firstDayRow, breakStartColumn, firstDayRow \+ displayDays\(group\.rows\)\.length - 1, breakEndColumn\)/);
  assert.match(generator, /workbook\.addWorksheet\('Session details'/);
});

test('generated timetable can be edited and uses stable light subject colors', () => {
  assert.match(generator, /Edit timetable/);
  assert.match(generator, /Save edits/);
  assert.match(generator, /updateGeneratedRow/);
  assert.match(generator, /SUBJECT_COLORS/);
  assert.match(generator, /subjectColor\(item\.course\)\.excel/);
});

test('successful generation refreshes the timetable product catalog without unmounting its result panel', () => {
  assert.match(timetableProduct, /onGenerated=\{\(\) => managementApi\.academicCatalog\(\)\.then\(setCatalog\)\}/);
  assert.match(generator, /success: `Timetable generated \(\$\{job\.sessions\.length\} session\(s\)\)\.\$\{qualityNote\(job\.quality\)\}`/);
});

test('administrators configure priority-aware teacher time preferences for both data sources', () => {
  assert.match(generator, /preferred_start_time: t\.preferredStart/);
  assert.doesNotMatch(generator, /Teacher preferred teaching times/);
  assert.match(administration, /function TeacherTimePreferenceFields/);
  assert.match(administration, /preferencePriority: teacher\.preferencePriority/);
  assert.match(manualWorkspace, /Preferred teaching time/);
  assert.match(manualWorkspace, /value="maximum">Maximum priority/);
  assert.match(generator, /Configure teacher time preferences/);
  assert.match(generator, /openAcademicFix\('teacher'\)/);
  assert.match(generator, /to="\/administration#academic-scheduling"/);
});

test('generation reconnects to the same persisted server job after reopening the page', () => {
  assert.match(generator, /GENERATION_STORAGE_KEY/);
  assert.match(generator, /window\.localStorage\.setItem/);
  assert.match(generator, /saveGeneration\(generationStorageKey, \{ jobId, snapshot, selectedDepartmentIds/);
  assert.match(generator, /GENERATION_STORAGE_KEY_PREFIX.*storageScope/s);
  assert.match(generator, /saved\.status === 'completed'/);
  assert.match(generator, /pollJob\(saved\.jobId, saved\.snapshot/);
  assert.match(generator, /You may close this tab and return/);
  assert.match(generator, /saved\.previous\?\.status === 'completed'/);
  assert.doesNotMatch(generator, /GENERATION_MAX_AGE_MS/);
  assert.doesNotMatch(generator, /saved\.catalogSignature !== catalogSignature\(catalog\)/);
});

test('generation shows bounded automatic retry progress', () => {
  assert.match(generator, /Generation attempt \$\{status\.attempt \|\| 1\} of up to \$\{status\.maxAttempts \|\| 6\}/);
  assert.match(generator, /<progress[^>]+value=\{status\.progress \|\| 0\}[^>]+max="100"/);
  assert.match(generator, /Generation stops automatically when the \{searchMinutes\}-minute limit is reached/);
  assert.match(generator, /progress: Math\.max\(0, Math\.min\(100, Number\(job\.progress\) \|\| 0\)\)/);
  assert.match(generator, /search_budget_minutes: searchMinutes/);
  assert.match(generator, /\(index \+ 1\) \* 5/);
  assert.match(generator, /Failed attempts retry automatically with a different scheduling order/);
  assert.match(generator, /estimated_remaining_seconds/);
});

test('successful generation distinguishes optional review items from hard failures', () => {
  assert.match(generator, /Generated successfully — review optional preferences/);
  assert.match(generator, /Every required session passed the hard-constraint validator/);
  assert.match(generator, /These items do not prevent applying the timetable/);
  assert.match(generator, /!warning\.startsWith\('\[CAPACITY\]'\)/);
  assert.match(generator, /warning\.includes\('reliability path'\)/);
  assert.match(generator, /warning\.replace\(\/\^\\\[\[A-Z\]\+\\\]\\s\*\//);
  assert.doesNotMatch(generator, /warnings\.join\(' '\)/);
});

test('generation failures provide actionable repair links', () => {
  assert.match(generator, /job\.diagnostics \|\| \[\]/);
  assert.match(generator, /How to resolve this/);
  assert.match(generator, /diagnostic\.path/);
  assert.match(generator, /openAcademicFix\(diagnostic\.editor\)/);
});

test('generation uses current teacher approvals and configurable teaching-day boundaries', () => {
  assert.match(generator, /approvedCourseIds \|\| \[\]\)\.includes\(course\.id\)/);
  assert.match(generator, /day_start_time: morningStart/);
  assert.match(generator, /Morning classes start/);
  assert.match(generator, /Teaching day ends/);
  assert.match(generator, /day_end_time: teachingEnd/);
  assert.match(generator, /await managementApi\.updateDaySettings/);
  assert.match(generator, /type="time" step="1800"/);
  assert.match(generator, /Break: \{displayTime\(minutesFromTime\(breakStart\)\)\}/);
  assert.match(generator, /no session may overlap the break/);
});

test('weekly preview provides a keyboard-accessible horizontal scroll region', () => {
  assert.match(generator, /overflow-x-auto overscroll-x-contain/);
  assert.match(generator, /Scroll horizontally to see later times/);
  assert.match(generator, /tabIndex=\{0\}/);
});

test('solver snapshot preserves catalog room names for preview and export', () => {
  assert.match(generator, /name: r\.name \|\| r\.code \|\| r\.id/);
  assert.match(generator, /const roomName = room\.name \|\| session\.room/);
});

test('organization generation can use cross-department resources and identifies borrowing', () => {
  assert.match(generator, /organizationAdmin \|\| selected\.has\(item\.departmentId\)/);
  assert.match(generator, /departments: \(catalog\.allDepartments \|\| departments\)/);
  assert.match(generator, /crossDepartmentTeacher: Boolean\(session\.cross_dept_teacher\)/);
  assert.match(generator, /borrowedRoom: Boolean\(session\.borrowed\)/);
  assert.match(generator, /each light-red entry identifies exactly whether its course, teacher, room, or lab was borrowed/);
  assert.match(generator, /FFFECACA/);
});

test('organization resource guidance distinguishes semester days from room availability', () => {
  assert.match(generator, /workingDays: calendarDays/);
  assert.match(generator, /Home departments are prioritized/);
  assert.match(generator, /only with an active sharing grant/);
  assert.match(generator, /constraint_modes: \{ section_daily_minimum: 'hard', section_idle_gap: 'hard' \}/);
});

test('borrowed resources include their owning department and stronger red treatment', () => {
  assert.match(generator, /teacherDepartment: teacherDepartmentLabel/);
  assert.match(generator, /departmentReference\(roomDepartment/);
  assert.match(generator, /Course borrowed from \{session\.courseDepartment\}/);
  assert.match(generator, /Teacher borrowed from \{session\.teacherDepartment\}/);
  assert.match(generator, /borrowed from \{session\.roomDepartment\}/);
  assert.doesNotMatch(generator, />Borrowed resource</i);
  assert.match(generator, /#FECACA/);
  assert.match(generator, /FFFECACA/);
});

test('student timetable hides cross-department borrowing details; admin keeps them', async () => {
  const source = generator.slice(generator.indexOf('export function studentTimetableRows'), generator.indexOf('async function exportTimetable'));
  const studentTimetableRows = new Function(`${source.replace('export ', '')}; return studentTimetableRows;`)();
  const rows = [{ course: 'OS', teacher: 'T', room: 'Lab 2', borrowed: true, borrowedCourse: true, courseDepartment: 'CS',
    crossDepartmentTeacher: true, teacherDepartment: 'EE', borrowedRoom: true, roomDepartment: 'ME' }];
  const [student] = studentTimetableRows(rows);
  assert.equal(student.borrowed || student.borrowedCourse || student.crossDepartmentTeacher || student.borrowedRoom, false);
  assert.equal(student.course, 'OS');
  assert.equal(student.room, 'Lab 2');
  assert.equal(rows[0].borrowed, true, 'admin rows are not mutated');
  assert.match(generator, /viewAudience === 'admin' && generatedRows\.some\(\(row\) => row\.borrowed\)/);
  assert.match(generator, /ssms-timetable-\$\{audience\}-/);
});
