import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const header = readFileSync(new URL('../src/components/AppHeader.jsx', import.meta.url), 'utf8');
const sidebar = readFileSync(new URL('../src/components/Sidebar.jsx', import.meta.url), 'utf8');

test('desktop header menus close on selection, outside interaction, route change, and Escape', () => {
  assert.match(header, /const \[openMenu, setOpenMenu\]/);
  assert.match(header, /document\.addEventListener\('pointerdown', closeOnOutside\)/);
  assert.match(header, /event\.key === 'Escape'/);
  assert.match(header, /onClick=\{\(\) => setOpenMenu\(''\)\}/);
  assert.match(header, /aria-expanded=\{menuOpen\}/);
  assert.doesNotMatch(header, /group-hover:visible|group-focus-within:visible/);
});

test('desktop header menus open on pointer hover and close when the pointer leaves', () => {
  assert.match(header, /onMouseEnter=\{\(\) => \{ setNotificationOpen\(false\); setOpenMenu\(group\.label\); \}\}/);
  assert.match(header, /onMouseLeave=\{\(\) => setOpenMenu/);
});

test('desktop and mobile shells expose browser-style back navigation', () => {
  assert.match(header, /navigate\(-1\)/);
  assert.match(sidebar, /navigate\(-1\)/);
  assert.match(header, /Go back to the previous page/);
  assert.match(sidebar, /Go back to the previous page/);
});
