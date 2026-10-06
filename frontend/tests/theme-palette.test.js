import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const login = readFileSync(new URL('../src/pages/LoginPage.jsx', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../src/pages/SignupPage.jsx', import.meta.url), 'utf8');
const landing = readFileSync(new URL('../src/pages/LandingPage.jsx', import.meta.url), 'utf8');
const publicChrome = readFileSync(new URL('../src/components/PublicSiteChrome.jsx', import.meta.url), 'utf8');

const luminance = (hex) => {
  const channels = hex.match(/[a-f\d]{2}/gi).map((value) => Number.parseInt(value, 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
};
const contrast = (first, second) => {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
};

test('shared application light theme uses the approved blue palette', () => {
  assert.match(styles, /--bg-color:\s*#F5F9FF/i);
  assert.match(styles, /--accent-primary:\s*#2563EB/i);
  assert.match(styles, /--accent-secondary:\s*#3B82F6/i);
  assert.match(styles, /--auth-background:\s*#F5F9FF/i);
});

test('authentication uses clean centered cards without split promotional panels', () => {
  assert.doesNotMatch(login, /#071c33|text-cyan-/i);
  assert.match(login, /auth-card[\s\S]*max-w-lg/);
  assert.doesNotMatch(login, /lg:grid-cols-2|bg-secondary/);
  assert.match(signup, /auth-card[\s\S]*max-w-2xl/);
  assert.doesNotMatch(signup, /<aside|lg:grid-cols-\[\.8fr_1\.2fr\]/);
});

test('public and shared palettes contain no legacy orange accent', () => {
  const sources = `${styles}\n${landing}\n${publicChrome}`;
  assert.doesNotMatch(sources, /#e38614|#c8730d|#cf8121|#fff3e2|#99580b|#ead3b5|#fffaf2|#fbe8ce|#fff8ee|#f0a13e/i);
});

test('dark theme uses neutral black surfaces with readable text', () => {
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--bg-color:\s*#272727/i);
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--surface-elevated:\s*#353535/i);
  assert.doesNotMatch(styles.match(/\[data-theme='dark'\][\s\S]*?\n\}/)?.[0] || '', /#0b1220|#111827|#172033|#1e2b40/i);
  assert.ok(contrast('FFFFFF', '272727') >= 7, 'primary dark text should exceed enhanced contrast');
  assert.ok(contrast('C3C3C3', '353535') >= 4.5, 'muted dark text should remain readable on cards');
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--accent-primary:\s*#237A4B/i);
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--on-primary-text:\s*#FFFFFF/i);
  assert.ok(contrast('FFFFFF', '237A4B') >= 4.5, 'green dark-theme controls need readable white text');
});

test('every solid green primary surface enforces white text', () => {
  assert.match(styles, /\.bg-primary,[\s\S]*\[data-theme='dark'\] \.btn-primary[\s\S]*color:\s*#FFFFFF/);
});

test('dark theme keeps accent text white and warning notices use theme-aware contrast', () => {
  assert.match(styles, /\[data-theme='dark'\] \.text-primary,[\s\S]*\.text-status-success[\s\S]*color:\s*#FFFFFF/);
  assert.match(styles, /\.status-banner-warning[\s\S]*color:\s*#2563EB[\s\S]*background-color:\s*#EAF3FF/);
  assert.match(styles, /\[data-theme='dark'\] \.status-banner-warning[\s\S]*color:\s*#FFFFFF/);
});

test('shared secondary buttons have a visible themed surface and dark-mode white text', () => {
  assert.match(styles, /\.btn-secondary\s*\{[\s\S]*background-color:\s*var\(--accent-primary-soft\)[\s\S]*border:\s*1px solid var\(--accent-primary\)/);
  assert.match(styles, /\[data-theme='dark'\] \.btn-secondary,[\s\S]*color:\s*#FFFFFF/);
});
