import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('visitors receive public navigation and authenticated users receive onboarding', async () => {
  const [app, chrome, landing, welcome] = await Promise.all([
    read('App.jsx'), read('components/PublicSiteChrome.jsx'), read('pages/LandingPage.jsx'), read('pages/WelcomePage.jsx'),
  ]);
  assert.match(app, /!isAuthenticated && <PublicHeader/);
  assert.match(app, /path="\/welcome"/);
  assert.match(chrome, /aria-label="Public navigation"/);
  assert.match(chrome, /group-focus-within:visible/);
  assert.match(chrome, /aria-controls="public-mobile-navigation"/);
  assert.match(chrome, /event\.key === 'Escape'/);
  assert.match(landing, /role="tablist"/);
  assert.match(landing, /aria-selected=\{active\}/);
  assert.match(landing, /id="overview"/);
  assert.match(landing, /Platform overview/);
  assert.match(landing, /to="\/signup" aria-label=\{`Request access to/);
  assert.match(landing, /Already have access\? Sign in/);
  assert.match(chrome, /to="\/#overview"/);
  assert.match(landing, /Similarity is shown with the configured threshold—not presented as certainty/);
  assert.match(welcome, /Your active access/);
});

test('successful sign-in always opens the welcome page first', async () => {
  const login = await read('pages/LoginPage.jsx');
  assert.match(login, /const postLoginPath = '\/welcome'/);
  assert.match(login, /navigate\(postLoginPath, \{ replace: true \}\)/);
  assert.doesNotMatch(login, /location\.state\?\.from \|\| '\/'/);
});

test('registration explains owner review and never implies immediate activation', async () => {
  const signup = await read('pages/SignupPage.jsx');
  assert.match(signup, /pending request/i);
  assert.match(signup, /platform owner approves/i);
  assert.match(signup, /Submit access request/);
});

test('manual timetable workspace keeps the generator contract and adds guided readiness', async () => {
  const workspace = await read('components/ManualTimetableWorkspace.jsx');
  assert.match(workspace, /Generation readiness/);
  assert.match(workspace, /Guided manual workspace/);
  assert.match(workspace, /Let’s build your first timetable/);
  assert.match(workspace, /aria-expanded=\{open\}/);
  assert.match(workspace, /Complete the previous step to unlock/);
  assert.match(workspace, /Unsaved changes/);
  assert.match(workspace, /<TimetableGenerator catalog=\{catalog\}/);
});
