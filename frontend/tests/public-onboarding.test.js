import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { postLoginDestination } from '../src/lib/accountNavigation.js';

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

test('sign-in opens welcome unless continuing a bounded institution invitation', async () => {
  const login = await read('pages/LoginPage.jsx');
  assert.equal(postLoginDestination(undefined), '/welcome');
  for (const target of ['https://attacker.example', '//attacker.example', '/dashboard', '/accept-invitation?', '/accept-invitation?id=' + 'x'.repeat(257)]) {
    assert.equal(postLoginDestination(target), '/welcome');
  }
  assert.equal(postLoginDestination('/accept-invitation?id=a%26b&redirect=https://attacker.example'), '/accept-invitation?id=a%26b');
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
  // Guidance is now one page per data group, each blocked until its rows are complete.
  assert.match(workspace, /const dataSteps = \[/);
  assert.match(workspace, /Add at least one \$\{noun\} to continue\./);
  assert.match(workspace, /aria-expanded=\{open\}/);
  assert.match(workspace, /Complete the previous step to unlock/);
  assert.match(workspace, /Unsaved changes/);
  assert.match(workspace, /<TimetableGenerator catalog=\{catalog\}/);
});
