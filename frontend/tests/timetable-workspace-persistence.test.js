import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const workspace = read('components/ManualTimetableWorkspace.jsx');
const generator = read('components/TimetableGenerator.jsx');
const api = read('management-api.js');
const academicApi = read('academic-api.js');
const productPage = read('pages/TimetableProductPage.jsx');

test('FR-TIMETABLE-002: manual workspace autosaves drafts to the account and mirrors them locally', () => {
  assert.match(workspace, /DRAFT_KEY_PREFIX = 'irid\.timetable-workspace-draft/);
  assert.match(workspace, /AUTOSAVE_DELAY_MS/);
  assert.match(workspace, /writeDraft\(draftKey, \{ workspace, baseUpdatedAt: updatedAt/);
  assert.match(workspace, /Restored unsaved changes from this browser/);
  assert.match(workspace, /addEventListener\('beforeunload', guard\)/);
  assert.match(workspace, /Changes save to your account automatically/);
  assert.doesNotMatch(workspace, /Your changes stay local until you save/);
});

test('manual workspace never overwrites the server copy after a failed load', () => {
  assert.match(workspace, /Your workspace could not be loaded/);
  assert.match(workspace, /Editing is paused so an empty page cannot overwrite your saved work/);
  assert.match(workspace, /Retry loading/);
});

test('manual workspace resolves concurrent-save conflicts instead of last-write-wins', () => {
  assert.match(api, /saveTimetableWorkspace: \(workspace, expectedUpdatedAt\)/);
  assert.match(workspace, /error\.status === 409 && error\.data\?\.workspace/);
  assert.match(workspace, /This workspace was changed elsewhere/);
  assert.match(workspace, /Use the latest saved copy/);
  assert.match(workspace, /Keep my changes and overwrite/);
});

test('save status is announced and server readiness feedback is advisory', () => {
  assert.match(workspace, /role="status" aria-live="polite"[^>]*>\{saveSummary\}/);
  assert.match(workspace, /kept in this browser and will be retried automatically/);
  assert.match(workspace, /Before generating: /);
  assert.match(workspace, /setReadiness\(result\.validation \|\| null\)/);
});

test('every API client shares one error normalizer that exposes status and code', () => {
  assert.match(api, /export function apiErrorMessage/);
  assert.match(api, /failure\.status = response\.status/);
  assert.match(api, /failure\.code = data\?\.error\?\.code/);
  assert.match(api, /response\.status === 429/);
  assert.match(academicApi, /import \{ apiError, fallbackMessage, networkError \} from "\.\/management-api\.js"/);
  assert.doesNotMatch(academicApi, /Academic request failed/);
});

test('generation polling survives transient failures and explains expired jobs', () => {
  assert.match(generator, /MAX_POLL_FAILURES = 5/);
  assert.match(generator, /error\.status === 404/);
  assert.match(generator, /no longer available \(it expired or the service restarted\)/);
  assert.match(generator, /consecutiveFailures < MAX_POLL_FAILURES/);
  assert.match(generator, /Progress updates stopped; the generation may still be running/);
});

test('printed timetables carry the tenant institution name, never a hardcoded university', () => {
  assert.doesNotMatch(generator, /Mardan/i);
  assert.match(generator, /institution: String\(result\.institutionName \|\| ''\)\.trim\(\)/);
  assert.match(generator, /first\.institution \? <p/);
  assert.match(generator, /institution\.value = institutionName\.toUpperCase\(\)/);
  assert.match(productPage, /institutionName=\{institutionName\}/);
  assert.match(productPage, /organizationName/);
  assert.match(workspace, /Institution name \(printed on generated timetables\)/);
  assert.match(workspace, /institutionName=\{workspace\.institutionName\}/);
});

test('manual mode keeps one editable source for day settings', () => {
  assert.match(generator, /const canEditDayWindow = dataSource === 'system' && organizationAdmin;/);
  assert.match(generator, /Edit these times in the Teaching day step; they are saved with your workspace\./);
  assert.match(workspace, /max=\{type==='number'\?180:undefined\}/);
});
