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
  assert.match(page, /\[customize, setCustomize\] = useState\(false\)/);
  assert.match(page, /\[roomConfirmed, setRoomConfirmed\] = useState\(true\)/);
  assert.match(page, /actualStart: scheduledStart/);
  assert.match(page, /actualEnd: scheduledEnd/);
  assert.match(page, /useState\("teacher_device"\)/);
});

test('stopping a class closes the camera and requires review before attendance submission', () => {
  assert.match(page, /setWebcamSession\(null\)/);
  assert.match(page, /I reviewed attendance/);
  assert.match(page, /Submit attendance/);
  assert.match(page, /CheckCircle2/);
  assert.match(page, /XCircle/);
  assert.match(page, /registrationNumber/);
});

test('Stop class closes the device webcam before ending the server session', () => {
  assert.match(page, /if \(stop\) setWebcamSession\(null\);/);
  assert.doesNotMatch(page, /if \(stop && webcamSession\?\.activeSessionId === sessionId\)/);
});

test('start class moves focus and the viewport to the class setup panel', () => {
  assert.match(page, /startPanelRef = useRef/);
  assert.match(page, /scrollIntoView\(\{ behavior: reducedMotion \? "auto" : "smooth", block: "start" \}\)/);
  assert.match(page, /focus\(\{ preventScroll: true \}\)/);
  assert.match(page, /panelRef=\{startPanelRef\}/);
});

test('the start-now scheduling choice uses the primary action color', () => {
  assert.match(page, /className="btn-primary min-h-\[44px\] px-md rounded-md"[\s\S]*Start now or choose another time/);
});

test('attendance review is a compact action on each class history row', () => {
  assert.doesNotMatch(page, /entry\.sessionState === "submitted" \? "Edit submitted attendance" : "Review attendance"/);
  assert.match(history, /onReview\(session\.sessionId\)/);
  assert.match(history, /absolute right-sm top-2/);
});

test('class setup and attendance review are normal sections that receive direct focus', () => {
  assert.doesNotMatch(page, /teacher-start-panel/);
  assert.match(page, /flat-card scroll-mt-24 p-lg space-y-md/);
  assert.match(page, /reviewPanelRef = useRef/);
  assert.match(page, /ref=\{reviewPanelRef\}/);
  assert.match(page, /\[review\]/);
});

test('the repeated session action is consistently labelled Start class', () => {
  assert.doesNotMatch(page, /Start another class/);
  assert.match(page, /Start class/);
  const startActions = [...page.matchAll(/className="btn-primary min-h-\[44px\] px-lg rounded-md inline-flex items-center justify-center gap-sm"[\s\S]{0,160}Start class/g)];
  assert.equal(startActions.length, 2);
});
