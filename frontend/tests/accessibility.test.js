import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('application shell preserves keyboard and locale accessibility contracts', () => {
  const app = read('../src/App.jsx');
  const css = read('../src/index.css');
  const locale = read('../src/context/LocaleContext.jsx');

  assert.match(app, /href="#main-content"/, 'skip link must target the main landmark');
  assert.match(app, /id="main-content"/, 'main landmark must keep a stable id');
  assert.match(css, /:focus-visible/, 'visible keyboard focus styles are required');
  assert.match(css, /prefers-reduced-motion/, 'reduced-motion preference must be honored');
  assert.match(locale, /document\.documentElement\.lang/, 'selected language must update document language');
  assert.match(locale, /document\.documentElement\.dir/, 'Urdu must activate RTL document direction');
});

test('navigation preserves accessible mobile drawer behavior', () => {
  const sidebar = read('../src/components/Sidebar.jsx');
  assert.match(sidebar, /aria-expanded=\{open\}/);
  assert.match(sidebar, /aria-controls="mobile-navigation"/);
  assert.match(sidebar, /event\.key === 'Escape'/);
  assert.match(sidebar, /buttonRef\.current\?\.focus\(\)/);
  assert.match(sidebar, /min-h-\[44px\]/);
});
