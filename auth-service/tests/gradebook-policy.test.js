import test from 'node:test';
import assert from 'node:assert/strict';
import { administratorCanCorrect, LAB_MAXIMUMS, maximumFor, teacherCanEdit, validateScore } from '../src/gradebook-policy.js';

test('lecture and lab assessment boundaries are exact', () => {
  assert.deepEqual(validateScore('lecture', 'quiz1', 2.5), { score: 2.5, maximum: 2.5 });
  assert.ok(validateScore('lecture', 'quiz1', 2.5001).error);
  assert.deepEqual(validateScore('lab', 'task16', 1.5625), { score: 1.5625, maximum: 1.5625 });
  assert.equal(Object.values(LAB_MAXIMUMS).slice(0, 16).reduce((sum, value) => sum + value, 0), 25);
  assert.equal(maximumFor('lab', 'lab_paper'), 25);
  assert.equal(maximumFor('lab', 'viva'), 50);
});

test('invalid, negative and unknown scores fail closed', () => {
  for (const value of [NaN, Infinity, -1, 'not-a-number']) assert.ok(validateScore('lecture', 'mid', value).error);
  assert.ok(validateScore('lecture', 'unknown', 1).error);
});

test('teacher and administrator edit windows never overlap', () => {
  const now = new Date('2026-09-18T12:00:00.000Z');
  for (const [deadline, teacher, admin] of [[null, true, false], ['2026-09-18T11:59:59.999Z', false, true], [now.toISOString(), false, true], ['2026-09-18T12:00:00.001Z', true, false]]) {
    assert.equal(teacherCanEdit(deadline, now), teacher);
    assert.equal(administratorCanCorrect(deadline, now), admin);
  }
});
