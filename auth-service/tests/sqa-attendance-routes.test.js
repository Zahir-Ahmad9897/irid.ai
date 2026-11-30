// SQA (independent) route tests for teacher review, finalize, correction and
// authorization on real PostgreSQL (PGlite + all migrations). Only Better
// Auth's session lookup is stubbed. Tests named "SQA-DEFECT" are expected to
// fail on the current code and document a defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance, insertActiveSession } from './helpers/attendance-db.js';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@127.0.0.1:1/unused';
process.env.BETTER_AUTH_SECRET ||= 'test-secret-test-secret-test-secret-0123';
process.env.BETTER_AUTH_URL ||= 'http://127.0.0.1:3001';

const { db } = await import('../src/db.js');
const { auth } = await import('../src/auth.js');
const { createManagementRouter } = await import('../src/management.js');

async function harness({ modules = ['attendance_beta'] } = {}) {
  const { query, client } = await attendanceDatabase();
  const ids = await seedAttendance(query);
  ids.otherDepartment = randomUUID();
  await query(`UPDATE academic_semesters SET is_active=true WHERE id=$1`, [ids.semester]);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,$2,'D2','Other dept')`, [ids.otherDepartment, ids.org]);
  await query(`INSERT INTO organization(id,name) VALUES('org-b','B')`);
  await query(`INSERT INTO "user"(id,name) VALUES('admin-user','Admin'),('dept-admin-other','DA'),('foreign-teacher','FT')`);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m1','teacher-user',$1,'teacher'),('m2','co-teacher-user',$1,'teacher'),
    ('m3','admin-user',$1,'org_admin'),('m4','dept-admin-other',$1,'department_admin'),('m5','foreign-teacher','org-b','teacher')`, [ids.org]);
  await query(`INSERT INTO department_admin_assignments(department_id,member_id) VALUES($1,'m4')`, [ids.otherDepartment]);
  for (const org of [ids.org, 'org-b']) {
    for (const module of modules) {
      await query(`INSERT INTO organization_entitlements(organization_id,module_key,status,starts_at,changed_by_user_id) VALUES($1,$2,'active',NOW()-interval '1 day','teacher-user')`, [org, module]);
    }
  }
  const saved = { query: db.query, connect: db.connect, getSession: auth.api.getSession, mode: process.env.ATTENDANCE_TEST_MODE };
  db.query = query; db.connect = async () => client;
  let currentUser = 'teacher-user';
  auth.api.getSession = async () => (currentUser ? { user: { id: currentUser, role: 'user' } } : null);
  process.env.ATTENDANCE_TEST_MODE = 'true';
  const app = express(); app.use(express.json()); app.use(createManagementRouter());
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, user = 'teacher-user') => {
    currentUser = user;
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  };
  const close = async () => {
    server.close(); db.query = saved.query; db.connect = saved.connect; auth.api.getSession = saved.getSession;
    if (saved.mode === undefined) delete process.env.ATTENDANCE_TEST_MODE; else process.env.ATTENDANCE_TEST_MODE = saved.mode;
  };
  return { query, ids, call, close };
}

async function reviewSession(h) {
  const session = await insertActiveSession(h.query, h.ids);
  await h.query(`UPDATE attendance_records SET evidence_status='live_match' WHERE session_id=$1 AND student_id=$2`, [session, h.ids.students[0]]);
  const ended = await h.call(`/teacher/sessions/${session}/end`, 'POST');
  assert.equal(ended.status, 200, JSON.stringify(ended.data));
  return session;
}

async function finalizedOutsideTeacherWindow(h, classNumber = 1) {
  const session = await insertActiveSession(h.query, h.ids, { classNumber });
  await h.query(`UPDATE attendance_records SET status='present',evidence_status='live_match' WHERE session_id=$1 AND student_id=$2`, [session, h.ids.students[0]]);
  await h.query(`UPDATE attendance_records SET status='absent',reviewed_by_user_id='teacher-user' WHERE session_id=$1 AND status='unresolved'`, [session]);
  await h.query(`UPDATE class_sessions SET state='finalized',actual_end=NOW()-interval '49 hours',actual_start=NOW()-interval '50 hours',finalized_at=NOW()-interval '3 days',finalized_by_user_id='teacher-user',
    submitted_at=NOW()-interval '49 hours',teacher_editable_until=NOW()-interval '1 hour' WHERE id=$1`, [session]);
  return session;
}

const statuses = async (h, session) => new Map((await h.query(`SELECT student_id,status,evidence_status FROM attendance_records WHERE session_id=$1`, [session]))
  .rows.map((row) => [row.student_id, `${row.status}/${row.evidence_status}`]));

test('SQA INV-AUTH-001: unauthenticated, other-tenant and other-department callers cannot read or change attendance', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const records = h.ids.students.map((studentId) => ({ studentId, status: 'present', reason: 'x' }));
    const anon = await h.call(`/teacher/sessions/${session}/attendance`, 'GET', undefined, null);
    assert.equal(anon.status, 401);
    const foreignRead = await h.call(`/teacher/sessions/${session}/attendance`, 'GET', undefined, 'foreign-teacher');
    assert.equal(foreignRead.status, 404);
    const foreignFinalize = await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records }, 'foreign-teacher');
    assert.equal(foreignFinalize.status, 409);
    const foreignReject = await h.call(`/teacher/sessions/${session}/reject`, 'POST', { reason: 'not mine at all' }, 'foreign-teacher');
    assert.equal(foreignReject.status, 409);
    assert.equal((await h.query(`SELECT state FROM class_sessions WHERE id=$1`, [session])).rows[0].state, 'review');

    const finalized = await finalizedOutsideTeacherWindow(h, 2);
    const before = await statuses(h, finalized);
    const outsideDept = await h.call(`/academic/sessions/${finalized}/attendance`, 'PUT', {
      reason: 'Registrar evidence', records: [{ studentId: h.ids.students[0], status: 'absent' }],
    }, 'dept-admin-other');
    assert.notEqual(outsideDept.status, 200, 'department admin of another department must not correct');
    assert.deepEqual(await statuses(h, finalized), before);
  } finally { await h.close(); }
});

test('SQA FR-ATTEND-OVERRIDE-008 reason boundaries: 500 chars accepted, 501 refused, blank refused', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const [, s1] = h.ids.students;
    const tooLong = await h.call(`/teacher/sessions/${session}/attendance`, 'PUT', { records: [{ studentId: s1, status: 'late', reason: 'r'.repeat(501) }] });
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.data.error.rule, 'reason_too_long');
    const blank = await h.call(`/teacher/sessions/${session}/attendance`, 'PUT', { records: [{ studentId: s1, status: 'excused', reason: '   ' }] });
    assert.equal(blank.status, 400);
    assert.equal(blank.data.error.rule, 'reason_required_for_status');
    assert.equal((await statuses(h, session)).get(s1), 'unresolved/not_seen', 'refused review changes nothing');
    const exact = await h.call(`/teacher/sessions/${session}/attendance`, 'PUT', { records: [{ studentId: s1, status: 'late', reason: `  ${'r'.repeat(500)}  ` }] });
    assert.equal(exact.status, 200, JSON.stringify(exact.data));
    const audit = (await h.query(`SELECT actor_user_id,before_values,after_values FROM tenant_audit_events WHERE target_id=$1 AND action='REVIEW_ATTENDANCE'`, [session])).rows[0];
    assert.equal(audit.actor_user_id, 'teacher-user');
    assert.equal(audit.before_values.records[0].status, 'unresolved');
    assert.equal(audit.after_values.records[0].status, 'late');
    assert.equal(audit.after_values.records[0].reason.length, 500);
  } finally { await h.close(); }
});

test('SQA state machine: double finalize is refused and finalized records are not rewritten', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const [s0, s1, s2] = h.ids.students;
    const records = [{ studentId: s0, status: 'present' }, { studentId: s1, status: 'absent' }, { studentId: s2, status: 'absent' }];
    assert.equal((await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records })).status, 200);
    const second = await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records: records.map((r) => ({ ...r, status: 'excused', reason: 'second try' })) });
    assert.equal(second.status, 409);
    assert.equal((await statuses(h, session)).get(s1), 'absent/manual');
    const reject = await h.call(`/teacher/sessions/${session}/reject`, 'POST', { reason: 'too late to reject' });
    assert.equal(reject.status, 409, 'finalized attendance cannot be rejected');
    const audits = (await h.query(`SELECT count(*)::int n FROM tenant_audit_events WHERE target_id=$1 AND action='FINALIZE_ATTENDANCE'`, [session])).rows[0].n;
    assert.equal(audits, 1);
  } finally { await h.close(); }
});

test('SQA finalize must cover the exact roster (duplicate ids cannot hide a missing student)', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const [s0, s1] = h.ids.students;
    const partial = await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records: [
      { studentId: s0, status: 'present' }, { studentId: s1, status: 'absent' }, { studentId: s1, status: 'absent' },
    ] });
    assert.equal(partial.status, 409);
    assert.equal((await h.query(`SELECT state FROM class_sessions WHERE id=$1`, [session])).rows[0].state, 'review');
  } finally { await h.close(); }
});

test('SQA-DEFECT lost update: approving a stale attendance correction request silently overwrites a later admin correction', async () => {
  const h = await harness();
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const [seen] = h.ids.students;
    const requested = await h.call('/teacher/correction-requests', 'POST', {
      kind: 'attendance', sessionId: session, studentId: seen, proposedValue: 'absent', reason: 'Student left early',
    });
    assert.equal(requested.status, 201, JSON.stringify(requested.data));
    // Meanwhile an administrator corrects the same record directly.
    const corrected = await h.call(`/academic/sessions/${session}/attendance`, 'PUT', {
      reason: 'Registrar: medical certificate', records: [{ studentId: seen, status: 'excused' }],
    }, 'admin-user');
    assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
    // The pending request was raised against 'present'; the record is now 'excused'.
    const approved = await h.call(`/academic/correction-requests/${requested.data.id}/review`, 'POST', { decision: 'approved', reason: 'OK' }, 'admin-user');
    const status = (await statuses(h, session)).get(seen);
    assert.ok(approved.status === 409 || status === 'excused/live_match',
      `stale request (previous 'present') was applied over the newer correction: HTTP ${approved.status}, record now ${status}`);
  } finally { await h.close(); }
});

test('SQA-DEFECT FR-ATTEND-CORRECT-021: an attendance correction request needs the attendance module', async () => {
  // Attendance module lapsed; the organization still has assessments.
  const h = await harness({ modules: ['assessments'] });
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const created = await h.call('/teacher/correction-requests', 'POST', {
      kind: 'attendance', sessionId: session, studentId: h.ids.students[0], proposedValue: 'absent', reason: 'Student left early',
    });
    assert.equal(created.status, 403, `expected 403 without the attendance module, got ${created.status} ${JSON.stringify(created.data)}`);
  } finally { await h.close(); }
});

test('SQA-DEFECT FR-ATTEND-OVERRIDE-008 cross-route: admin correction reason is not bounded like the teacher reason (500)', async () => {
  const h = await harness();
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const corrected = await h.call(`/academic/sessions/${session}/attendance`, 'PUT', {
      reason: 'r'.repeat(5000), records: [{ studentId: h.ids.students[0], status: 'absent' }],
    }, 'admin-user');
    assert.equal(corrected.status, 400, `5000-char reason was stored: HTTP ${corrected.status}`);
  } finally { await h.close(); }
});

test('SQA FR-ATTEND-SUMMARY-006/REPORT-009: report totals equal finalized records; a rejected session is excluded', async () => {
  const h = await harness();
  try {
    await h.query(`INSERT INTO "user"(id,name) VALUES('owner-user','O')`);
    const [s0, s1, s2] = h.ids.students;
    // Class 1 finalized: s0 camera present, s1 manual present, s2 late (camera).
    const c1 = await insertActiveSession(h.query, h.ids, { classNumber: 1 });
    await h.query(`UPDATE attendance_records SET status='present',evidence_status='live_match' WHERE session_id=$1 AND student_id=$2`, [c1, s0]);
    await h.query(`UPDATE attendance_records SET status='present',evidence_status='manual',reviewed_by_user_id='teacher-user',review_reason='seen' WHERE session_id=$1 AND student_id=$2`, [c1, s1]);
    await h.query(`UPDATE attendance_records SET status='late',evidence_status='live_match' WHERE session_id=$1 AND student_id=$2`, [c1, s2]);
    await h.query(`UPDATE class_sessions SET state='finalized',actual_start=NOW()-interval '3 days',actual_end=NOW()-interval '3 days'+interval '90 minutes',finalized_at=NOW(),finalized_by_user_id='teacher-user',submitted_at=NOW(),teacher_editable_until=NOW()+interval '48 hours' WHERE id=$1`, [c1]);
    // Class 2 rejected (all absent): must not count.
    const c2 = await insertActiveSession(h.query, h.ids, { classNumber: 2 });
    await h.query(`UPDATE attendance_records SET status='absent',reviewed_by_user_id='teacher-user' WHERE session_id=$1`, [c2]);
    await h.query(`UPDATE class_sessions SET state='rejected',rejected_by_user_id='teacher-user',rejected_at=NOW(),rejection_reason='Wrong class' WHERE id=$1`, [c2]);
    const report = await h.call(`/academics/offerings/${h.ids.offering}/attendance`, 'GET', undefined, 'admin-user');
    assert.equal(report.status, 200, JSON.stringify(report.data));
    const byId = new Map(report.data.students.map((s) => [s.id, s]));
    assert.equal(byId.get(s0).percentage, 100);
    assert.equal(byId.get(s0).presentByCamera, 1);
    assert.equal(byId.get(s1).presentByManual, 1);
    assert.equal(byId.get(s2).presentByCamera, 1);
    assert.equal(byId.get(s0).pending, 0);
    assert.deepEqual([report.data.evidence.presentByCamera, report.data.evidence.presentByManual], [2, 1]);
    assert.equal(report.data.rules.minimumAttendance, 75);
  } finally { await h.close(); }
});
