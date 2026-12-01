import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const governance = readFileSync(new URL('../src/components/obe/ObeGovernance.jsx', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../src/pages/AcademicWorkspace.jsx', import.meta.url), 'utf8');

test('Deep Learning OBE template supplies governed HEC-aligned outcomes and a complete blueprint', () => {
  assert.match(governance, /HEC Computer Science Curriculum 2025/);
  assert.match(governance, /CLO1 \| Explain neural-network fundamentals[\s\S]*CLO4 \| Analyze model results/);
  assert.match(governance, /PLO1[\s\S]*PLO3[\s\S]*PLO5[\s\S]*PLO2/);
  assert.match(governance, /16 \| Project evaluation and course review/);
  assert.match(governance, /Use Deep Learning template/);
  assert.match(governance, /institutional approval remains required/i);
});

test('an empty SE-412 course file opens with a complete unsaved learning draft', () => {
  assert.match(workspace, /const deepLearningObeDraft = \(\) =>/);
  assert.match(workspace, /HEC Computer Science Curriculum 2025/);
  assert.match(workspace, /studentTarget: 50/);
  assert.match(workspace, /cohortTarget: 60/);
  assert.match(workspace, /QZ1[\s\S]*FIN3/);
  assert.match(workspace, /setDirty\(!d\.file && !specification && deepLearning\)/);
  assert.match(workspace, /not institutional approval/);
});

test('OBE workspace restores position, expanded steps, drafts, and selected offering', () => {
  assert.match(workspace, /irid\.obe\.workspace\.scroll-y/);
  assert.match(workspace, /ResizeObserver/);
  assert.match(workspace, /visibilitychange/);
  assert.match(workspace, /window\.scrollTo\(\{ top: target/);
  assert.match(workspace, /irid\.obe\.workspace\.offering/);
  assert.match(governance, /irid\.obe\.workflow\.\$\{number\}\.open/);
  assert.match(governance, /irid\.obe\.program-version\.draft/);
  assert.match(governance, /irid\.obe\.course-specification\.draft/);
});

test('OBE course file takes question marks itself, links component grades, and initially shows three weeks', () => {
  // The gradebook stores component totals in another table; OBE attainment needs
  // per-question marks, so the course file must keep its own marks grid.
  assert.match(workspace, /<QuestionMarks doc=\{doc\}/);
  assert.match(workspace, /to=\{`\/gradebook\?offering=\$\{encodeURIComponent\(id\)\}`\}/);
  assert.match(workspace, /slice\(0, weeksExpanded \? doc\.weeklyPlan\.length : 3\)/);
  assert.match(workspace, /See more weeks/);
  assert.match(workspace, /aria-expanded=\{weeksExpanded\}/);
  assert.match(workspace, /URLSearchParams\(window\.location\.search\)\.get\("offering"\)/);
});

test('agent reviews distinguish deterministic evidence sufficiency from model probability', () => {
  assert.match(workspace, /Evidence sufficiency:/);
  assert.match(workspace, /Rule-based uncertainty:/);
  assert.match(workspace, /Evidence limitations:/);
});

test('agent workflow cards expose privacy-preserving audit drill-down', () => {
  assert.match(workspace, /View workflow audit details/);
  for (const label of ['Correlation ID', 'Input hash', 'Requested by', 'Cited evidence', 'Calculation \/ policy'])
    assert.match(workspace, new RegExp(label));
  assert.doesNotMatch(workspace, /workflow\.inputSnapshot/);
});

test('OBE governance exposes explanations, independent moderation, trends, and model evaluation', () => {
  assert.match(workspace, /Evidence explanation/);
  assert.match(workspace, /attainedStudents/);
  assert.match(governance, /Review longitudinal attainment/);
  assert.match(governance, /recurring PLO gaps/);
  assert.match(governance, /Evaluate the configured agent model/);
  assert.match(governance, /different institution administrator must approve/i);
});
