import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workspace = readFileSync(new URL('../src/pages/AcademicWorkspace.jsx', import.meta.url), 'utf8');

test('new policy drafts start from the 75% default, not 5%', () => {
  assert.match(workspace, /useState\(\{\s*minimumAttendance: 75,/);
  assert.doesNotMatch(workspace, /minimumAttendance: 5,/);
  assert.doesNotMatch(workspace, /5% mandatory/);
});

test('attendance report states whether the default or an approved policy applies', () => {
  assert.match(workspace, /System default \(no approved policy assigned\)/);
  assert.match(workspace, /Approved institution policy/);
  assert.match(workspace, /uses the system default of \$\{data\.rules\.minimumAttendance\}% minimum attendance/);
});

test('attendance report separates camera-backed from manually entered attendance', () => {
  assert.match(workspace, /<th>Attended · camera match<\/th>/);
  assert.match(workspace, /<th>Attended · manual entry<\/th>/);
  assert.match(workspace, /\{s\.presentByCamera\}/);
  assert.match(workspace, /\{s\.presentByManual\}/);
  assert.match(workspace, /manual entry share \$\{data\.evidence\.manualSharePercentage\.toFixed\(1\)\}%/);
});
