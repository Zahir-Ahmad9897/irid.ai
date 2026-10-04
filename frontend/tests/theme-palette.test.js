import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const login = readFileSync(new URL('../src/pages/LoginPage.jsx', import.meta.url), 'utf8');

const luminance = (hex) => {
  const channels = hex.match(/[a-f\d]{2}/gi).map((value) => Number.parseInt(value, 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
};
const contrast = (first, second) => {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
};

test('shared application theme uses the approved warm palette', () => {
  assert.match(styles, /--bg-color:\s*#F4F5ED/i);
  assert.match(styles, /--accent-primary:\s*#E38614/i);
  assert.match(styles, /--accent-secondary:\s*#CF8121/i);
  assert.match(styles, /--auth-background:\s*#F4F5ED/i);
});

test('authentication avoids the legacy navy and cyan presentation', () => {
  assert.doesNotMatch(login, /#071c33|text-cyan-/i);
  assert.match(login, /bg-secondary/);
});

test('dark theme uses neutral black surfaces with readable text', () => {
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--bg-color:\s*#050505/i);
  assert.match(styles, /\[data-theme='dark'\][\s\S]*--surface-elevated:\s*#121212/i);
  assert.doesNotMatch(styles.match(/\[data-theme='dark'\][\s\S]*?\n\}/)?.[0] || '', /#0b1220|#111827|#172033|#1e2b40/i);
  assert.ok(contrast('F7F7F2', '050505') >= 7, 'primary dark text should exceed enhanced contrast');
  assert.ok(contrast('ADADA4', '121212') >= 4.5, 'muted dark text should remain readable on cards');
  assert.ok(contrast('171109', 'E38614') >= 4.5, 'orange controls need readable foreground text');
});
