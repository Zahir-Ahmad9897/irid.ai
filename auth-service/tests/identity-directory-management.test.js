import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const management = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');

test('organization and department administrators share a tenant-scoped people directory', () => {
  assert.match(management, /router\.get\('\/department-enrollments'/);
  assert.match(management, /const scope = await academicActor\(request\)/);
  assert.match(management, /p\.organization_id = \$2/);
  assert.match(management, /\$1::uuid\[\] IS NULL OR d\.id = ANY/);
  assert.match(management, /departmentId/);
  assert.match(management, /enrollmentYear/);
});

test('profile corrections and archival are scoped, audited, and guard dependent data', () => {
  assert.match(management, /router\.patch\('\/people\/:personId'/);
  assert.match(management, /'UPDATE_PERSON'/);
  assert.match(management, /router\.delete\('\/people\/:personId'/);
  assert.match(management, /Remove the active biometric enrollment/);
  assert.match(management, /active course offerings/);
  assert.match(management, /'ARCHIVE_PERSON'/);
});

test('section and assignment scheduling data excludes inactive semesters', () => {
  assert.match(management, /JOIN academic_semesters s ON s\.id=section\.semester_id WHERE section\.organization_id=\$1 AND s\.is_active/);
});
