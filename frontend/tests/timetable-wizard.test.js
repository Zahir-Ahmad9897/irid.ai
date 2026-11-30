import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const wizard = read('../src/components/StepWizard.jsx');
const generator = read('../src/components/TimetableGenerator.jsx');
const page = read('../src/pages/TimetableProductPage.jsx');
const manual = read('../src/components/ManualTimetableWorkspace.jsx');
const manifestApi = read('../src/management-api.js');

test('wizard shows one step at a time but keeps every step mounted so nothing typed is lost', () => {
  assert.match(wizard, /hidden=\{itemIndex !== current\}/);
  assert.doesNotMatch(wizard, /steps\.filter\(/, 'steps must not be unmounted when hidden');
  assert.match(wizard, /Step \{current \+ 1\} of \{steps\.length\}/);
  assert.match(wizard, /aria-current=\{active \? 'step' : undefined\}/);
});

test('a blocked step cannot be passed with Next or by jumping ahead, and says why', () => {
  assert.match(wizard, /disabled=\{Boolean\(step\.blocker\)\}/);
  assert.match(wizard, /steps\.slice\(current, target\)\.every\(\(item\) => !item\.blocker\)/);
  assert.match(wizard, /id="wizard-blocker" role="status"/);
  assert.match(wizard, /aria-describedby=\{step\.blocker \? 'wizard-blocker' : undefined\}/);
});

test('moving between steps focuses the new step heading and respects reduced motion', () => {
  assert.match(wizard, /headingRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(wizard, /prefers-reduced-motion: reduce/);
  assert.match(wizard, /tabIndex=\{-1\}/);
});

test('system data flow: Rules, Days & weekdays, Departments & hours, Check resources, Generate', () => {
  assert.match(page, /leadingSteps=\{\[rulesStep, daysStep\]\}/);
  assert.match(page, /id: 'days', title: 'Days & weekdays'/);
  assert.match(generator, /\.\.\.leadingSteps,\s*\{ id: 'scope', title: 'Departments & hours'/);
  assert.match(generator, /\{ id: 'check', title: 'Check resources'/);
  assert.match(generator, /\{ id: 'generate', title: 'Generate'/);
  assert.doesNotMatch(page, /<details className="flat-card p-lg">/, 'the long single-page layout is gone');
});

test('manual data flow gives every data group its own page, then the shared generation steps', () => {
  assert.match(page, /<ManualTimetableWorkspace storageScope=\{user\?\.id\} leadingSteps=\{\[rulesStep\]\} \/>/);
  assert.match(manual, /leadingSteps=\{\[\.\.\.leadingSteps, \.\.\.dataSteps\]\}/);
  for (const id of ['departments', 'semesters', 'sections', 'courses', 'teachers', 'assignments', 'rooms', 'teaching-day']) {
    assert.match(manual, new RegExp(`\{ id: '${id}', title: `));
  }
  assert.match(manual, /if \(page\) return <section id=\{anchor\}/);
  assert.match(manual, /\{saveBar\}/, 'save status stays visible on every manual step');
});

test('generation requires the earlier steps, while a running or finished job opens on Generate', () => {
  assert.match(generator, /scopeIssue = selectedDepartmentIds\.length === 0/);
  assert.match(generator, /scopeBlocker = resultsVisible \? '' : scopeIssue/);
  assert.match(generator, /checkBlocker = resultsVisible \? '' : checkIssue/);
  assert.match(generator, /goToStep\(saved\.status === 'completed' \? 'review' : 'generate', \{ replace: true \}\)/);
  assert.match(generator, /useStickyState\('', `irid\.timetable-wizard\.v2:\$\{dataSource\}:\$\{storageScope\}`\)/);
});

test('a disabled Generate names the exact missing requirement and links to that step', () => {
  assert.match(generator, /checkIssue = !generationReady \? 'Fix the items marked in red\.' : !confirmed \? 'Tick the confirmation box at the bottom\.'/);
  assert.match(generator, /Generate is not available yet\./);
  assert.match(generator, /onClick=\{\(\) => goToStep\(generateNeeds\.stepId\)\}/);
  assert.match(generator, /issue: checkIssue/);
});

test('the step bar ticks only truly complete steps and flags steps that need attention', () => {
  assert.match(wizard, /const done = itemIndex < current && !needsAttention;/);
  assert.match(wizard, /\(needs attention\)/);
});

test('each step has its own address so browser Back/Forward and refresh keep the place', () => {
  assert.match(generator, /useSearchParams/);
  assert.match(generator, /next\.set\('step', stepId\)/);
  assert.match(generator, /const stepIndex = Math\.max\(0, wizardSteps\.findIndex\(\(step\) => step\.id === requestedStep\)\)/);
});

test('results live on their own Review & export step, opened automatically when generation finishes', () => {
  assert.match(generator, /\{ id: 'review', title: 'Review & export'/);
  assert.match(generator, /const reviewStep = <>/);
  assert.match(generator, /warnings: job\.warnings \|\| \[\] \}\);\s*goToStep\('review'\);/);
  assert.match(generator, /'Generate a timetable to continue\.'/);
  const generateStep = generator.slice(generator.indexOf('const generateStep = <>'), generator.indexOf('const reviewStep = <>'));
  assert.doesNotMatch(generateStep, /generated-timetable-title/, 'the result grid is not on the Generate page');
});

test('a generated timetable is kept on the server per data source until its owner deletes it', () => {
  // Manual and system timetables no longer overwrite each other in the browser.
  assert.match(generator, /generationStorageKey = `\$\{GENERATION_STORAGE_KEY_PREFIX\}:\$\{dataSource\}:\$\{storageScope\}`/);
  assert.match(generator, /\(legacy\.snapshot\.data_source \|\| 'system'\) !== dataSource/);
  // The server copy wins; the browser copy is only the outage fallback.
  assert.match(generator, /server = await managementApi\.timetableDraft\(dataSource\)/);
  assert.match(generator, /if \(!serverReachable\) return local;/);
  // Deleted on another device: the stale browser copy is dropped, not shown.
  assert.match(generator, /if \(localCompleted\?\.synced\) \{/);
  // A browser-only timetable from before server drafts is uploaded once.
  assert.match(generator, /if \(localCompleted\) await syncDraft\(localCompleted\);/);
  // Edits and applying update the server copy.
  assert.match(generator, /saveGeneration\(generationStorageKey, updated\);\s*await syncDraft\(updated\);/);
  assert.match(generator, /if \(shown\) await syncDraft\(\{ \.\.\.shown, applied: true \}\);/);
  assert.match(manifestApi, /timetableDraft: \(dataSource\) => timetableRequest\(`\/drafts\//);
});

test('deleting a generated timetable is confirmed, removes the server copy, and keeps it on failure', () => {
  assert.match(generator, /onClick=\{\(\) => setConfirmingDelete\(true\)\}/);
  assert.match(generator, /role="alertdialog"/);
  assert.match(generator, /Deleting cannot be undone\./);
  assert.match(generator, /autoFocus onClick=\{\(\) => setConfirmingDelete\(false\)\}/);
  const remove = generator.slice(generator.indexOf('const deleteTimetable = async'), generator.indexOf('// Wizard steps owned by the generator'));
  assert.match(remove, /await managementApi\.deleteTimetableDraft\(dataSource, shown\?\.jobId\)/);
  // Any failure except "already gone" leaves the timetable in place.
  assert.match(remove, /if \(error\.status !== 404\) \{[\s\S]*?return;/);
  assert.ok(remove.indexOf('clearGeneration(generationStorageKey)') > remove.indexOf('deleteTimetableDraft'),
    'the browser copy is cleared only after the server delete');
});

test('a failed or running new generation never removes the timetable already shown', () => {
  const generateFn = generator.slice(generator.indexOf('const generate = async'), generator.indexOf('const generatedRows ='));
  assert.doesNotMatch(generateFn, /setGenerated\(null\)|setApplied\(false\)/);
  assert.match(generator, /setEditing\(false\);\s*setApplied\(false\);\s*setStatus\(\{ pending: false, error: '', success: `Timetable generated/);
});

test('progress polling resumes after a remount instead of freezing a running job', () => {
  const start = generator.indexOf('aliveRef.current = true;');
  const cleanup = generator.slice(start, generator.indexOf('}, []);', start));
  assert.match(cleanup, /aliveRef\.current = false;/);
  assert.match(cleanup, /clearInterval\(pollTimerRef\.current\)/);
  assert.match(cleanup, /restoredGenerationRef\.current = null;/, 'unmount must re-arm the restore effect that restarts polling');
  assert.match(generator, /if \(restoredGenerationRef\.current === generationStorageKey \|\| !departments\.length\) return;/);
});
