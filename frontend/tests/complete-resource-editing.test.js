import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const people = readFileSync(new URL('../src/components/DepartmentEnrollmentDirectory.jsx', import.meta.url), 'utf8');
const academics = readFileSync(new URL('../src/components/AcademicAdministration.jsx', import.meta.url), 'utf8');
const enrollment = readFileSync(new URL('../src/pages/EnrollPage.jsx', import.meta.url), 'utf8');

test('student and faculty edit panels expose enrollment and login fields without revealing passwords', () => {
  assert.match(people, /Login email/);
  assert.match(people, /New password/);
  assert.match(people, /Confirm new password/);
  assert.match(people, /Leave blank to keep current password/);
  assert.match(people, /Batch \/ cohort identifier \*/);
  assert.match(people, /Specialization \*/);
  assert.match(people, /Recognition images \(optional\)/);
  assert.match(people, /type="file"[^>]+multiple/);
  assert.match(people, /addIdentitySample/);
});

test('room and course creation and editing expose their complete supported fields', () => {
  for (const label of ['Room type', 'Capacity', 'Available to other departments', 'Hours per session', 'Sessions per week']) {
    assert.match(academics, new RegExp(label));
  }
  assert.match(academics, /roomType: draft\.roomType/);
  assert.match(academics, /sessionHours: Number\(draft\.sessionHours\)/);
});

test('destructive actions close any active editor and editors close deletion prompts', () => {
  assert.match(people, /closeEditor\(\);setDeletion\(entry\)/);
  assert.match(people, /setDeletion\(null\);clearEditPhotos\(\);setEditing/);
  assert.match(academics, /if \(roomRemoval\) setRoomEdit\(null\)/);
  assert.match(academics, /if \(courseRemoval\) setCourseEdit\(null\)/);
  assert.match(people, /deleteTenantIdentity\(deletion\.biometricIdentityId\)[\s\S]*archivePerson\(deletion\.id/);
});

test('profile mutation feedback scrolls into view and receives keyboard focus', () => {
  assert.match(people, /messageRef\.current\?\.scrollIntoView/);
  assert.match(people, /messageRef\.current\?\.focus/);
  assert.match(people, /tabIndex=\{-1\}/);
  assert.match(people, /profile archived successfully/);
});

test('single enrollment places image selection first and uses a full-width two-column details form', () => {
  assert.match(enrollment, /max-w-6xl/);
  assert.match(enrollment, /className="space-y-lg"><div className="flat-card bg-surface-base/);
  assert.match(enrollment, /flat-card grid gap-md p-lg md:grid-cols-2/);
  assert.match(enrollment, /md:col-span-2/);
});

test('archived profiles are hidden by default and can be searched and restored', () => {
  assert.match(people, /Include archived profiles/);
  assert.match(people, /entry\.archivedAt\?'Archived'/);
  assert.match(people, /restorePerson\(entry\)/);
});
