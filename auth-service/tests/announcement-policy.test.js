import test from 'node:test';
import assert from 'node:assert/strict';
import { announcementAudienceFor, validateAnnouncementInput } from '../src/announcement-policy.js';

test('organization administrators can target only department administrators', () => {
  assert.equal(announcementAudienceFor('org_admin'), 'department_admin');
  assert.equal(announcementAudienceFor('owner'), 'department_admin');
  assert.match(validateAnnouncementInput({ message: 'Hello', targetRole: 'teacher' }, 'org_admin').error, /only/);
});

test('department administrators default to teachers and may target students', () => {
  assert.equal(announcementAudienceFor('department_admin'), 'teacher');
  assert.deepEqual(validateAnnouncementInput({ message: '  Staff meeting  ' }, 'department_admin'), {
    message: 'Staff meeting', targetRole: 'teacher',
  });
  assert.deepEqual(validateAnnouncementInput({ message: 'Class update', targetRole: 'student' }, 'department_admin'), {
    message: 'Class update', targetRole: 'student',
  });
});

test('other roles cannot send and empty or oversized messages are rejected', () => {
  assert.equal(announcementAudienceFor('teacher'), null);
  assert.ok(validateAnnouncementInput({ message: 'Hello' }, 'teacher').error);
  assert.ok(validateAnnouncementInput({ message: '   ' }, 'org_admin').error);
  assert.ok(validateAnnouncementInput({ message: 'x'.repeat(2001) }, 'org_admin').error);
});
