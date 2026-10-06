import test from 'node:test';
import assert from 'node:assert/strict';
import { currentSemester, expectedCompletionYear } from '../src/lib/studentProgression.js';

test('Fall 2023 cohort completes in 2027 and is in semester 7 in Fall 2026', () => {
  assert.equal(expectedCompletionYear(2023), 2027);
  assert.equal(currentSemester(2023, new Date(2026, 8, 26), 'fall'), 7);
});

test('Spring 2024 cohort is in semester 6 in Fall 2026', () => {
  assert.equal(expectedCompletionYear(2024), 2028);
  assert.equal(currentSemester(2024, new Date(2026, 9, 3), 'spring'), 6);
});

test('cohort semester is not reported before intake or after semester eight', () => {
  assert.equal(currentSemester(2023, new Date(2023, 0, 1), 'fall'), null);
  assert.equal(currentSemester(2023, new Date(2028, 8, 1), 'fall'), null);
});
