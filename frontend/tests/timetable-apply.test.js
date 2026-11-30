import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/management-api.js', import.meta.url), 'utf8');

test('generated institution timetables require an explicit apply action', () => {
  assert.match(generator, /Apply timetable/);
  assert.match(generator, /applyGeneratedTimetable/);
  assert.match(api, /academic\/timetable\/apply/);
  assert.match(generator, /previous slot\(s\) were replaced/);
  assert.match(generator, /Teacher dashboards now follow this timetable/);
});

test('publication sends authoritative resource identifiers and edited slots', () => {
  for (const field of ['courseId', 'semesterId', 'departmentId', 'teacherId', 'roomId', 'sectionIds', 'dayOfWeek', 'startTime', 'endTime']) {
    assert.match(generator, new RegExp(`${field}:`));
  }
  assert.match(generator, /teacherIds: row\.teacherIds/);
  assert.match(generator, /co_teacher_ids/);
});

test('generated timetable preview can be explicitly removed without deleting applied entries', () => {
  assert.match(generator, /Delete timetable/);
  assert.match(generator, /const deleteTimetable = async/);
  assert.match(generator, /clearGeneration\(generationStorageKey\)/);
  assert.match(generator, /setGenerated\(null\)/);
  assert.match(generator, /The applied timetable remains active/);
  assert.match(generator, /setApplied\(true\)/);
  assert.match(generator, /localStorage\.removeItem/);
  assert.match(generator, /status: 'running', previous/);
  assert.match(generator, /if \(saved\?\.previous\) saveGeneration\(generationStorageKey, saved\.previous\)/);
});
