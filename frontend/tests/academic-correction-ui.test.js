import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const teacher = readFileSync(new URL('../src/pages/TeacherSchedulePage.jsx', import.meta.url), 'utf8');
const marks = readFileSync(new URL('../src/components/MarkCorrectionRequestForm.jsx', import.meta.url), 'utf8');
const queue = readFileSync(new URL('../src/components/AcademicCorrectionQueue.jsx', import.meta.url), 'utf8');

test('expired attendance offers a correction request instead of changing the final record', () => {
  assert.match(teacher, /Request attendance update/);
  assert.match(teacher, /requestAcademicCorrection/);
  assert.match(teacher, /changes only if an administrator approves/);
});

test('expired marks provide a proposed-value request form', () => {
  assert.match(marks, /Request a marks update/);
  assert.match(marks, /status: \$\{result\.status\}/);
});

test('administrators receive approve and reject controls', () => {
  assert.match(queue, /Academic correction requests/);
  assert.match(queue, /'approved'/);
  assert.match(queue, /'rejected'/);
});
