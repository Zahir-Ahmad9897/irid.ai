import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');

test('section setup lists only active semesters for every administrator role', () => {
  assert.match(source, /const activeSemesters = scoped\(catalog\.semesters\)\.filter\(\(semester\) => semester\.isActive\)/);
  assert.match(source, /label="Active semester"[^>]+items=\{activeSemesters\}/);
  assert.match(source, /<h3 id="section-register-title"[^>]*>Active semester sections<\/h3>\{activeSemesters\.slice\(0, visibleCount\)\.map/);
});

test('department administrators retain direct section creation guidance', () => {
  assert.match(source, /Department and organization admins can add sections directly to active semesters/);
  assert.match(source, /Create \{kind\}/);
});
