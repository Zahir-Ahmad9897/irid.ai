import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const page = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const history = readFileSync(new URL('../src/components/ClassAttendanceHistory.jsx', import.meta.url), 'utf8');

test('each teacher class identifies its semester and section', () => {
  assert.match(page, /Semester \{entry\.semester\}/);
  assert.match(page, /Section \{entry\.sectionCode\}/);
});

test('teacher schedule explains approved courses that are not yet attendance-ready', () => {
  assert.match(page, /data\.approvedCourses\?\.length/);
  assert.match(page, /Courses awaiting timetable placement/);
  assert.match(page, /Course approval makes you eligible/);
  assert.match(page, /assignedTeacherNames/);
  assert.doesNotMatch(page, /No courses are assigned to you\./);
});

test('teacher class setup defaults to the applied schedule and device webcam', () => {
  // Outside testing mode the class starts at the applied timetable time.
  assert.match(page, /\[customize, setCustomize\] = useState\(Boolean\(testingMode\)\)/);
  assert.match(page, /\[roomConfirmed, setRoomConfirmed\] = useState\(true\)/);
  assert.match(page, /actualStart: testingMode \? currentWindow\.start : scheduledStart/);
  assert.match(page, /actualEnd: testingMode \? currentWindow\.end : scheduledEnd/);
  assert.match(page, /useState\("teacher_device"\)/);
});

test('stopping a class closes the camera and requires review before attendance submission', () => {
  assert.match(page, /navigate\(`\/teaching\/review\/\$\{sessionId\}`\)/);
  assert.match(page, /I reviewed attendance/);
  assert.match(page, /Submit attendance/);
  assert.match(page, /CheckCircle2/);
  assert.match(page, /XCircle/);
  assert.match(page, /registrationNumber/);
});

test('initial attendance submission sends the complete reviewed roster to atomic finalization', () => {
  assert.match(page, /const records = review\.students\.map/);
  assert.match(page, /finalizeAttendance\(review\.sessionId, records\)/);
});

test('Stop class closes the device webcam before ending the server session', () => {
  // Leaving the live page unmounts the camera panel before endClass is awaited.
  const stopFlow = page.slice(page.indexOf('const openReview = useCallback'));
  assert.ok(stopFlow.indexOf('navigate(`/teaching/review/${sessionId}`)') < stopFlow.indexOf('await managementApi.endClass(sessionId)'));
});

test('stopping a class reports the complete present and absent roster totals', () => {
  assert.match(page, /Full roster returned:/);
  assert.match(page, /result\.summary\?\.total \?\? result\.students\.length/);
  assert.match(page, /present/);
  assert.match(page, /absent/);
});

// FR-TEACH-SCHEDULE-UI-001: each step is its own page, not a panel scrolled into view.
test('start, live camera and review are separate pages that start at the top with focus', () => {
  assert.match(page, /navigate\(`\/teaching\/start\/\$\{entry\.id\}`/);
  assert.match(page, /<Route path="start\/:entryId"/);
  assert.match(page, /<Route path="live\/:sessionId"/);
  assert.match(page, /<Route path="review\/:sessionId"/);
  assert.match(page, /window\.scrollTo\?\.\(0, 0\)/);
  assert.match(page, /viewRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.doesNotMatch(page, /scrollIntoView/);
  assert.match(page, /Back to my classes/);
});

test('the start-now scheduling choice uses the primary action color', () => {
  assert.match(page, /className="btn-primary min-h-\[44px\] px-md rounded-md"[\s\S]*Start now or choose another time/);
});

test('attendance review is a compact action on each class history row', () => {
  assert.doesNotMatch(page, /entry\.sessionState === "submitted" \? "Edit submitted attendance" : "Review attendance"/);
  assert.match(history, /onReview\(session\.sessionId\)/);
  assert.match(history, /lg:absolute lg:right-sm lg:top-2/);
});

test('reviewed attendance can be submitted or rejected with an audited reason', () => {
  assert.match(page, /Reject attendance/);
  assert.match(page, /Submit attendance/);
  assert.match(page, /managementApi\.rejectAttendance\(review\.sessionId, reason\)/);
  assert.match(page, /rejectionReason/);
});

test('submitted attendance exposes review and 48-hour delete actions', () => {
  assert.match(history, /session\.state === "finalized" && editableUntil && editableUntil > new Date\(\)/);
  assert.match(history, /Review attendance/);
  assert.match(history, /Delete attendance/);
  assert.match(page, /managementApi\.deleteAttendance\(session\.sessionId, reason\.trim\(\)\)/);
});

test('each course shows its three latest sessions until the teacher selects See all', () => {
  assert.match(history, /sort\(\(a, b\) => new Date\(b\.actualStart \|\| b\.scheduledStart\) - new Date\(a\.actualStart \|\| a\.scheduledStart\)\)/);
  assert.match(history, /noun="class sessions" initialCount=\{3\} revealAll/);
});

test('class setup and attendance review are normal sections that receive direct focus', () => {
  assert.doesNotMatch(page, /teacher-start-panel/);
  assert.match(page, /className="flat-card p-lg space-y-md"/);
  assert.match(page, /<h1 id="start-class-title"/);
  assert.match(page, /ReviewLoader sessionId=\{sessionId\}/);
});

test('the repeated session action is consistently labelled Start class', () => {
  assert.doesNotMatch(page, /Start another class/);
  assert.match(page, /Start class/);
  const startActions = [...page.matchAll(/className="btn-primary min-h-\[44px\] px-lg rounded-md inline-flex items-center justify-center gap-sm"[\s\S]{0,160}Start class/g)];
  assert.equal(startActions.length, 1, 'one Start class button covers new and repeated sessions');
});

test('FR-TEACH-SCHEDULE-UI-001: search matches course, section, room and day; the list is short until expanded', async () => {
  const { matchesClassSearch, visibleClasses } = await import('../src/lib/teacherSchedule.js');
  const entry = (id, extra = {}) => ({ id, courseCode: 'SE-204', courseTitle: 'Intro to Software Engineering', department: 'Software', semester: '3rd', sectionCode: 'A', roomCode: 'SE-CR1', roomName: 'Software Classroom 1', dayOfWeek: 3, ...extra });
  assert.ok(matchesClassSearch(entry(1), 'se-204 wednesday'));
  assert.ok(matchesClassSearch(entry(1), '  section   a '));
  assert.ok(matchesClassSearch(entry(1), 'cr1'));
  assert.ok(!matchesClassSearch(entry(1), 'friday'));
  const many = Array.from({ length: 8 }, (_, index) => entry(index, { sessionState: index === 7 ? 'active' : 'idle' }));
  const short = visibleClasses(many);
  assert.deepEqual(short.shown.map((item) => item.id), [0, 1, 2, 3, 4, 7], 'a running class is never hidden');
  assert.equal(short.hidden, 2);
  assert.equal(visibleClasses(many, { showAll: true }).shown.length, 8);
  assert.equal(visibleClasses(many, { query: 'se-204' }).shown.length, 8, 'searching shows every match');
  assert.equal(visibleClasses(many, { query: 'nothing' }).matches, 0);
});

test('each class card opens its attendance history and closes it again with Show less', () => {
  assert.match(page, /aria-expanded=\{detailsOpen\}/);
  assert.match(page, /detailsOpen \? "Show less" : `Attendance by class \(\$\{history\.length\}\)`/);
  assert.match(page, /showAll \? "Show less" : `Show all \$\{listing\.matches\} classes`/);
  assert.match(page, /<label htmlFor="teacher-class-search"/);
});

test('a refused class start pops up in a dialog instead of a banner off screen', () => {
  assert.match(page, /setStartRefusal\(error\.message \|\| "The class could not be started\. Try again\."\)/);
  assert.match(page, /<Dialog\s+open=\{Boolean\(startRefusal\)\}/);
  assert.match(page, /title="The class could not start"/);
});
