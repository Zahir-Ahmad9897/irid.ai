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

const palettes = [
  ['light', styles.match(/:root\s*\{([^}]+)/)[1]],
  ['dark', styles.match(/\[data-theme='dark'\]\s*\{([^}]+)/)[1]],
];
const ledger = readFileSync(new URL('../src/ledger.css', import.meta.url), 'utf8');
const tailwind = readFileSync(new URL('../tailwind.config.js', import.meta.url), 'utf8');
const light = Object.fromEntries([...palettes[0][1].matchAll(/--([\w-]+):\s*(#[a-f\d]{6})/gi)].map(([, key, value]) => [key, value]));

for (const [theme, css] of palettes) {
  const colors = { ...light, ...Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[a-f\d]{6})/gi)].map(([, key, value]) => [key, value])) };
  const requireContrast = (ink, paper, minimum) => {
    assert.ok(colors[ink] && colors[paper], `Missing token for ${ink} on ${paper}`);
    assert.ok(contrast(colors[ink], colors[paper]) >= minimum, `${ink} on ${paper} requires ${minimum}:1`);
  };
  test(`${theme} ledger text, controls, and focus meet their contrast targets`, () => {
    for (const surface of ['bg-color', 'surface-elevated', 'surface-hover', 'accent-primary-soft']) {
      for (const color of ['on-surface', 'on-surface-muted', 'on-surface-variant', 'accent-primary']) {
        requireContrast(color, surface, 4.5);
      }
      requireContrast('focus-ring', surface, 3);
      requireContrast('control-border', surface, 3);
    }
    requireContrast('on-primary-text', 'accent-primary', 4.5);
    requireContrast('on-primary-text', 'accent-primary-hover', 4.5);
    for (const tone of ['success', 'warning', 'error', 'info']) {
      requireContrast(`status-${tone}`, `status-${tone}-bg`, 4.5);
      requireContrast('focus-ring', `status-${tone}-bg`, 3);
    }
    assert.ok(contrast(colors['legacy-on-primary'], colors['legacy-primary-fill'] || colors['accent-primary']) >= 4.5);
    for (const fill of ['danger-fill', 'success-fill']) assert.ok(contrast('FFFFFF', colors[fill]) >= 4.5);
  });
}

test('modern and legacy filled controls use the foreground assigned to their fill', () => {
  assert.match(ledger, /ledger-button--primary\s*\{[^}]*color: var\(--on-primary-text\)/);
  assert.match(tailwind, /primary: 'var\(--legacy-primary-fill\)'/);
  assert.match(tailwind, /'on-primary': 'var\(--legacy-on-primary\)'/);
  assert.match(styles, /\.bg-primary\s*\{\s*color: var\(--legacy-on-primary\)/);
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
