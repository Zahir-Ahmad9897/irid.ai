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

test('profile corrections and archival are scoped, audited, and preserve referenced data', () => {
  assert.match(management, /router\.patch\('\/people\/:personId'/);
  assert.match(management, /'UPDATE_PERSON'/);
  assert.match(management, /intake_term=CASE WHEN person_type='student' THEN \$6 ELSE intake_term END/);
  assert.match(management, /router\.delete\('\/people\/:personId'/);
  assert.match(management, /Remove the active biometric enrollment/);
  assert.match(management, /UPDATE teachers SET archived_at=NOW\(\)/);
  assert.doesNotMatch(management.match(/router\.delete\('\/people\/:personId'[\s\S]*?router\.patch\('\/people\/:personId\/restore'/)?.[0] || '', /DELETE FROM teachers/);
  assert.match(management, /UPDATE course_enrollments SET dropped_at=GREATEST\(NOW\(\),enrolled_at\).*dropped_at IS NULL/);
  assert.match(management, /'ARCHIVE_PERSON'/);
  assert.equal((management.match(/FOR UPDATE OF p/g) || []).length >= 3, true);
  assert.doesNotMatch(management.match(/router\.patch\('\/people\/:personId'[\s\S]*?router\.delete\('\/organization\/departments/)?.[0] || '', /LEFT JOIN teachers[^`]+FOR UPDATE`/);
});

test('archived profiles can be searched and restored within the same role scope', () => {
  assert.match(management, /request\.query\.includeArchived === 'true'/);
  assert.match(management, /p\.archived_at AS "archivedAt"/);
  assert.match(management, /router\.patch\('\/people\/:personId\/restore'/);
  assert.match(management, /'RESTORE_PERSON'/);
});

test('organization admins are unbounded while department admins receive assigned department scope', () => {
  assert.match(management, /\['owner', 'org_admin'\]\.includes\(membership\.role\).*departmentIds: null/);
  assert.match(management, /department_admin_assignments WHERE member_id=\$1/);
  assert.match(management, /scope\.departmentIds && !scope\.departmentIds\.includes\(String\(current\.rows\[0\]\.department_id\)\)/);
});

test('profile editing includes scoped login email and optional audited password reset', () => {
  assert.match(management, /login_user\.email/);
  assert.match(management, /New passwords must match and contain at least 12 characters/);
  assert.match(management, /UPDATE account SET password=\$1/);
  assert.match(management, /DELETE FROM session WHERE "userId"=\$1/);
  assert.match(management, /passwordChanged: Boolean\(passwordHash\)/);
  assert.match(management, /let loginUserId = person\.user_id \|\| person\.teacher_user_id \|\| null/);
  assert.match(management, /m\.role='teacher'/);
  assert.match(management, /UPDATE teachers SET user_id=NULL WHERE organization_id=\$1 AND user_id=\$2 AND id<>\$3 AND archived_at IS NOT NULL/);
  assert.match(management, /UPDATE teachers SET user_id=\$1 WHERE id=\$2 AND user_id IS NULL/);
  assert.match(management, /linkedTeacherAccount/);
  assert.match(management, /people_organization_id_registration_number_key/);
  assert.match(management, /email or teacher account is already linked to another active profile/);
  assert.match(management, /auth\.api\.createUser\(\{ body: \{ name, email, password, role: 'user' \} \}\)/);
  assert.match(management, /role: 'teacher', organizationId: scope\.membership\.organizationId/);
  assert.match(management, /Enter and confirm a password of at least 12 characters to create a login/);
  assert.match(management, /if \(createdLoginUser\?\.id\) await removeCreatedUser/);
});

test('teacher schedule distinguishes approved courses from published timetable entries', () => {
  assert.match(management, /JOIN teacher_course_qualifications qualification ON qualification\.teacher_id=t\.id/);
  assert.match(management, /approvedCourses: approvedCourses\.rows/);
});

test('section and assignment scheduling data excludes inactive semesters', () => {
  assert.match(management, /JOIN academic_semesters s ON s\.id=section\.semester_id WHERE section\.organization_id=\$1 AND s\.is_active/);
});
