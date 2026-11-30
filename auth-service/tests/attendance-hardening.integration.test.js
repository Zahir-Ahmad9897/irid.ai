// Auto-attendance hardening (#4, #8, #11, #12, #20, #21, #22) on real
// PostgreSQL (PGlite + all migrations). Only Better Auth's session lookup is
// stubbed; routing, authorization, SQL and constraints are production code.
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

// Naive wall-clock time in the organization's default timezone (UTC+5, no DST).
const karachi = (offsetMinutes) => new Date(Date.now() + 5 * 3600_000 + offsetMinutes * 60_000).toISOString().slice(0, 19);
const karachiWeekday = () => { const day = new Date(Date.now() + 5 * 3600_000).getUTCDay(); return day === 0 ? 7 : day; };

async function harness({ testMode = true, modules = ['attendance_beta'] } = {}) {
  const { query, client } = await attendanceDatabase();
  const ids = await seedAttendance(query);
  await query(`UPDATE academic_semesters SET is_active=true WHERE id=$1`, [ids.semester]);
  await query(`INSERT INTO "user"(id,name) VALUES('admin-user','Admin')`);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m1','teacher-user',$1,'teacher'),('m3','admin-user',$1,'org_admin')`, [ids.org]);
  for (const module of modules) {
    await query(`INSERT INTO organization_entitlements(organization_id,module_key,status,starts_at,changed_by_user_id) VALUES($1,$2,'active',NOW()-interval '1 day','teacher-user')`, [ids.org, module]);
  }
  const saved = { query: db.query, connect: db.connect, getSession: auth.api.getSession, mode: process.env.ATTENDANCE_TEST_MODE };
  db.query = query; db.connect = async () => client;
  let currentUser = 'teacher-user';
  auth.api.getSession = async () => ({ user: { id: currentUser, role: 'user' } });
  if (testMode) process.env.ATTENDANCE_TEST_MODE = 'true'; else delete process.env.ATTENDANCE_TEST_MODE; // read when the router is built
  const app = express(); app.use(express.json()); app.use(createManagementRouter());
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, user = 'teacher-user') => {
    currentUser = user;
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  const close = async () => {
    server.close(); db.query = saved.query; db.connect = saved.connect; auth.api.getSession = saved.getSession;
    if (saved.mode === undefined) delete process.env.ATTENDANCE_TEST_MODE; else process.env.ATTENDANCE_TEST_MODE = saved.mode;
  };
  const startBody = (extra = {}) => ({
    timetableEntryId: ids.entry, scheduledDate: karachi(0).slice(0, 10), captureMode: 'teacher_device',
    actualStart: karachi(-5), actualEnd: karachi(55), overrideReason: 'Integration test start', ...extra,
  });
  return { query, ids, call, close, startBody };
}

async function addRoomCamera(h, sourceType = 'rtsp') {
  const camera = randomUUID();
  await h.query(`INSERT INTO cameras(id,organization_id,department_id,name,location,purpose,source_type,room_id,processing_profile)
    VALUES($1,$2,$3,'Room 1 camera','Room 1','attendance',$4,$5,'scrfd_minifasnet')`, [camera, h.ids.org, h.ids.department, sourceType, h.ids.room]);
  return camera;
}

const pairDevice = (h, camera, lastSeen) => h.query(`INSERT INTO edge_devices(id,organization_id,camera_id,name,secret_hash,last_seen_at)
  VALUES($1,$2,$3,'Edge 1',repeat('a',64),$4::timestamptz)`, [randomUUID(), h.ids.org, camera, lastSeen]);

/** A class already moved to review, with chosen evidence per student. */
async function reviewSession(h, evidence = ['live_match', 'not_seen', 'not_seen']) {
  const session = await insertActiveSession(h.query, h.ids);
  for (const [index, value] of evidence.entries()) {
    await h.query(`UPDATE attendance_records SET evidence_status=$3 WHERE session_id=$1 AND student_id=$2`, [session, h.ids.students[index], value]);
  }
  const ended = await h.call(`/teacher/sessions/${session}/end`, 'POST');
  assert.equal(ended.status, 200, JSON.stringify(ended.data));
  return session;
}

test('#4 room camera: no device or a stale edge device is refused with 409; a fresh one starts', async () => {
  const h = await harness();
  try {
    const camera = await addRoomCamera(h);
    const missing = await h.call('/teacher/sessions/start', 'POST', h.startBody({ captureMode: 'room_camera' }));
    assert.equal(missing.status, 409, JSON.stringify(missing.data));
    assert.match(missing.data.error.message, /no paired edge device/);

    await pairDevice(h, camera, new Date(Date.now() - 10 * 60_000).toISOString());
    const stale = await h.call('/teacher/sessions/start', 'POST', h.startBody({ captureMode: 'room_camera' }));
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.match(stale.data.error.message, /edge device is offline \(last seen .+\)\. Use your device camera or ask an admin/);
    assert.equal((await h.query(`SELECT count(*)::int n FROM class_sessions`)).rows[0].n, 0);

    await h.query(`UPDATE edge_devices SET last_seen_at=NOW()-interval '1 minute'`);
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody({ captureMode: 'room_camera' }));
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.cameraId, camera);
  } finally { await h.close(); }
});

test('#4 the teacher device camera is unaffected by an offline room camera', async () => {
  const h = await harness();
  try {
    await addRoomCamera(h); // enabled, never paired
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.cameraId, null);
  } finally { await h.close(); }
});

test('#11 students without an active face enrollment start as face_unavailable and stay unresolved', async () => {
  const h = await harness();
  try {
    await h.query(`INSERT INTO biometric_identity_records(id,organization_id,department_id,gallery_name,display_name,enrolled_by_user_id,person_id,enrollment_state)
      VALUES($1,$2,$3,'s0','Student 0','teacher-user',$4,'active'),($5,$2,$3,'s1','Student 1','teacher-user',$6,'failed')`,
    [randomUUID(), h.ids.org, h.ids.department, h.ids.students[0], randomUUID(), h.ids.students[1]]);
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(started.status, 201, JSON.stringify(started.data));
    const evidence = async () => new Map((await h.query(`SELECT student_id,evidence_status,status FROM attendance_records WHERE session_id=$1`, [started.data.sessionId]))
      .rows.map((row) => [row.student_id, `${row.status}/${row.evidence_status}`]));
    let rows = await evidence();
    assert.equal(rows.get(h.ids.students[0]), 'unresolved/not_seen');
    assert.equal(rows.get(h.ids.students[1]), 'unresolved/face_unavailable');
    assert.equal(rows.get(h.ids.students[2]), 'unresolved/face_unavailable');
    const stopped = await h.call(`/teacher/sessions/${started.data.sessionId}/end`, 'POST');
    assert.equal(stopped.data.summary.unresolved, 3);
    rows = await evidence();
    assert.equal(rows.get(h.ids.students[2]), 'unresolved/face_unavailable');
  } finally { await h.close(); }
});

test('#12/#13 outside test mode a class cannot start on a day the timetable does not schedule', async (t) => {
  const start = karachi(-5); const end = karachi(20);
  if (start.slice(0, 10) !== end.slice(0, 10)) return t.skip('class window crosses local midnight; rerun later');
  const h = await harness({ testMode: false }); // ATTENDANCE_TEST_MODE unset => enforced
  try {
    await h.query(`UPDATE academic_semesters SET active_weekdays=ARRAY[1,2,3,4,5,6,7]::smallint[] WHERE id=$1`, [h.ids.semester]);
    await h.query(`INSERT INTO organization_settings(organization_id,timezone,day_start,day_end,break_start,break_duration_minutes)
      VALUES($1,'Asia/Karachi','00:00','23:59',$2,30)`, [h.ids.org, end.slice(11, 16) <= '21:00' ? '21:30' : '00:30']);
    const otherDay = (karachiWeekday() % 7) + 1;
    await h.query(`UPDATE timetable_entries SET day_of_week=$2 WHERE id=$1`, [h.ids.entry, otherDay]);
    const refused = await h.call('/teacher/sessions/start', 'POST', h.startBody({ actualEnd: end }));
    assert.equal(refused.status, 409, JSON.stringify(refused.data));
    assert.match(refused.data.error.message, /timetabled for/);

    await h.query(`UPDATE timetable_entries SET day_of_week=$2 WHERE id=$1`, [h.ids.entry, karachiWeekday()]);
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody({ actualEnd: end }));
    assert.equal(started.status, 201, JSON.stringify(started.data));
  } finally { await h.close(); }
});

test('#8 finalize refuses manual late/excused or uncaptured present without a reason, naming the student', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const [seen, absentee, other] = h.ids.students;
    const submit = (records) => h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records });

    const noEvidence = await submit([{ studentId: seen, status: 'present' }, { studentId: absentee, status: 'present' }, { studentId: other, status: 'absent' }]);
    assert.equal(noEvidence.status, 400, JSON.stringify(noEvidence.data));
    assert.equal(noEvidence.data.error.studentId, absentee);
    assert.equal(noEvidence.data.error.rule, 'reason_required_without_camera_match');
    assert.match(noEvidence.data.error.message, /Student 1/);

    const late = await submit([{ studentId: seen, status: 'late' }, { studentId: absentee, status: 'absent' }, { studentId: other, status: 'absent' }]);
    assert.equal(late.status, 400);
    assert.equal(late.data.error.rule, 'reason_required_for_status');

    const tooLong = await submit([{ studentId: seen, status: 'present' }, { studentId: absentee, status: 'excused', reason: 'x'.repeat(501) }, { studentId: other, status: 'absent' }]);
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.data.error.rule, 'reason_too_long');
    assert.equal((await h.query(`SELECT state FROM class_sessions WHERE id=$1`, [session])).rows[0].state, 'review'); // nothing applied

    const ok = await submit([{ studentId: seen, status: 'present' }, { studentId: absentee, status: 'present', reason: 'Verified ID in class' }, { studentId: other, status: 'absent' }]);
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const audit = (await h.query(`SELECT before_values,after_values FROM tenant_audit_events WHERE target_id=$1 AND action='FINALIZE_ATTENDANCE'`, [session])).rows[0];
    const before = audit.before_values.records.find((row) => row.studentId === absentee);
    assert.deepEqual(before, { studentId: absentee, status: 'unresolved', evidenceStatus: 'not_seen', reason: null });
    const after = audit.after_values.records.find((row) => row.studentId === absentee);
    assert.deepEqual(after, { studentId: absentee, status: 'present', reason: 'Verified ID in class' });
  } finally { await h.close(); }
});

test('#8/#17 a system-drafted late needs no reason; teacher review audits before-values', async () => {
  const h = await harness();
  try {
    const session = await insertActiveSession(h.query, h.ids, { startOffset: '-40 minutes' });
    await h.query(`UPDATE attendance_records ar SET evidence_status='live_match',first_seen_at=cs.actual_start+interval '25 minutes'
      FROM class_sessions cs WHERE cs.id=ar.session_id AND ar.session_id=$1 AND ar.student_id=$2`, [session, h.ids.students[0]]);
    await h.call(`/teacher/sessions/${session}/end`, 'POST');
    const drafted = await h.query(`SELECT status FROM attendance_records WHERE session_id=$1 AND student_id=$2`, [session, h.ids.students[0]]);
    assert.equal(drafted.rows[0].status, 'late');

    const records = [{ studentId: h.ids.students[0], status: 'late' }, { studentId: h.ids.students[1], status: 'absent' }, { studentId: h.ids.students[2], status: 'absent' }];
    const saved = await h.call(`/teacher/sessions/${session}/attendance`, 'PUT', { records });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const audit = (await h.query(`SELECT before_values FROM tenant_audit_events WHERE target_id=$1 AND action='REVIEW_ATTENDANCE'`, [session])).rows[0];
    assert.equal(audit.before_values.records.find((row) => row.studentId === h.ids.students[1]).status, 'unresolved');
    const finalized = await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records });
    assert.equal(finalized.status, 200, JSON.stringify(finalized.data));

    const excusedNoReason = await h.call(`/teacher/sessions/${session}/attendance`, 'PUT', { records: [{ studentId: h.ids.students[1], status: 'excused' }] });
    assert.equal(excusedNoReason.status, 400);
    assert.equal(excusedNoReason.data.error.studentId, h.ids.students[1]);
  } finally { await h.close(); }
});

test('FR-ATTEND-EDGE-010: teacher finalize keeps reviewer-confirmed camera evidence (not relabelled manual)', async () => {
  const h = await harness();
  try {
    const session = await reviewSession(h);
    const [seen, confirmed, other] = h.ids.students;
    // A security reviewer reassigned a room-camera sighting to this student during review.
    await h.query(`UPDATE attendance_records SET status='present',evidence_status='uncertain',reviewed_by_user_id='admin-user',review_reason='Room camera possible match confirmed by a reviewer'
      WHERE session_id=$1 AND student_id=$2`, [session, confirmed]);
    const ok = await h.call(`/teacher/sessions/${session}/finalize`, 'POST', { records: [
      { studentId: seen, status: 'present' }, { studentId: confirmed, status: 'present' }, { studentId: other, status: 'absent' },
    ] });
    assert.equal(ok.status, 200, JSON.stringify(ok.data)); // unchanged status: no reason needed
    const rows = new Map((await h.query(`SELECT student_id,status,evidence_status FROM attendance_records WHERE session_id=$1`, [session]))
      .rows.map((row) => [row.student_id, `${row.status}/${row.evidence_status}`]));
    assert.equal(rows.get(seen), 'present/live_match');
    assert.equal(rows.get(confirmed), 'present/uncertain');
    assert.equal(rows.get(other), 'absent/manual');
  } finally { await h.close(); }
});

async function finalizedOutsideTeacherWindow(h) {
  // Built directly in SQL so it also works for organizations without the attendance module.
  const session = await insertActiveSession(h.query, h.ids);
  await h.query(`UPDATE attendance_records SET status='present',evidence_status='live_match' WHERE session_id=$1 AND student_id=$2`, [session, h.ids.students[0]]);
  await h.query(`UPDATE attendance_records SET status='absent',reviewed_by_user_id='teacher-user' WHERE session_id=$1 AND status='unresolved'`, [session]);
  await h.query(`UPDATE class_sessions SET state='finalized',actual_end=NOW()-interval '49 hours',actual_start=NOW()-interval '50 hours',finalized_at=NOW()-interval '3 days',finalized_by_user_id='teacher-user',
    submitted_at=NOW()-interval '49 hours',teacher_editable_until=NOW()-interval '1 hour' WHERE id=$1`, [session]);
  return session;
}

test('#20 admin correction keeps camera evidence and audits before-values', async () => {
  const h = await harness();
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const [seen, absentee] = h.ids.students;
    const corrected = await h.call(`/academic/sessions/${session}/attendance`, 'PUT', {
      reason: 'Registrar evidence', records: [{ studentId: seen, status: 'absent' }, { studentId: absentee, status: 'excused' }],
    }, 'admin-user');
    assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
    const rows = new Map((await h.query(`SELECT student_id,status,evidence_status,review_reason FROM attendance_records WHERE session_id=$1`, [session])).rows.map((row) => [row.student_id, row]));
    assert.equal(rows.get(seen).status, 'absent');
    assert.equal(rows.get(seen).evidence_status, 'live_match'); // not overwritten to manual
    assert.equal(rows.get(seen).review_reason, 'Registrar evidence');
    assert.equal(rows.get(absentee).evidence_status, 'not_seen');
    const audit = (await h.query(`SELECT actor_user_id,before_values,after_values,reason FROM tenant_audit_events WHERE target_id=$1 AND action='ADMIN_ATTENDANCE_CORRECTION'`, [session])).rows[0];
    assert.equal(audit.actor_user_id, 'admin-user');
    assert.deepEqual(audit.before_values.records, [
      { studentId: seen, status: 'present', evidenceStatus: 'live_match' },
      { studentId: absentee, status: 'absent', evidenceStatus: 'not_seen' },
    ]);
    assert.deepEqual(audit.after_values.records, [{ studentId: seen, status: 'absent' }, { studentId: absentee, status: 'excused' }]);
    assert.equal(audit.reason, 'Registrar evidence');
  } finally { await h.close(); }
});

test('#21 a security-only organization cannot correct attendance or approve attendance corrections', async () => {
  const h = await harness({ modules: ['security'] });
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const [seen] = h.ids.students;
    const corrected = await h.call(`/academic/sessions/${session}/attendance`, 'PUT', {
      reason: 'Registrar evidence', records: [{ studentId: seen, status: 'absent' }],
    }, 'admin-user');
    assert.equal(corrected.status, 403);

    const requestId = randomUUID();
    await h.query(`INSERT INTO academic_correction_requests(id,organization_id,department_id,requested_by_user_id,kind,target_key,session_id,student_id,previous_value,proposed_value,reason)
      VALUES($1,$2,$3,'teacher-user','attendance',$4,$5,$6,'"present"'::jsonb,'"absent"'::jsonb,'Student left early')`,
    [requestId, h.ids.org, h.ids.department, `${session}:${seen}`, session, seen]);
    const reviewed = await h.call(`/academic/correction-requests/${requestId}/review`, 'POST', { decision: 'approved', reason: 'Confirmed' }, 'admin-user');
    assert.equal(reviewed.status, 403, JSON.stringify(reviewed.data));
    const row = await h.query(`SELECT status FROM attendance_records WHERE session_id=$1 AND student_id=$2`, [session, seen]);
    assert.equal(row.rows[0].status, 'present');
  } finally { await h.close(); }
});

test('#20 an approved attendance correction request keeps evidence and records the previous status', async () => {
  const h = await harness();
  try {
    const session = await finalizedOutsideTeacherWindow(h);
    const [seen] = h.ids.students;
    const requestId = randomUUID();
    await h.query(`INSERT INTO academic_correction_requests(id,organization_id,department_id,requested_by_user_id,kind,target_key,session_id,student_id,previous_value,proposed_value,reason)
      VALUES($1,$2,$3,'teacher-user','attendance',$4,$5,$6,'"present"'::jsonb,'"absent"'::jsonb,'Student left early')`,
    [requestId, h.ids.org, h.ids.department, `${session}:${seen}`, session, seen]);
    const reviewed = await h.call(`/academic/correction-requests/${requestId}/review`, 'POST', { decision: 'approved', reason: 'Confirmed' }, 'admin-user');
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
    const row = (await h.query(`SELECT status,evidence_status FROM attendance_records WHERE session_id=$1 AND student_id=$2`, [session, seen])).rows[0];
    assert.deepEqual(row, { status: 'absent', evidence_status: 'live_match' });
    const audit = (await h.query(`SELECT before_values FROM tenant_audit_events WHERE target_id=$1 AND action='REVIEW_ACADEMIC_CORRECTION'`, [requestId])).rows[0];
    assert.deepEqual(audit.before_values, { status: 'pending', attendance: { status: 'present', evidenceStatus: 'live_match' } });
  } finally { await h.close(); }
});

test('#22 the schedule reports the organization timezone, falling back to the single default', async () => {
  const h = await harness();
  try {
    const section = randomUUID();
    await h.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A')`, [section, h.ids.org, h.ids.department, h.ids.semester]);
    await h.query(`UPDATE timetable_entries SET section_id=$2 WHERE id=$1`, [h.ids.entry, section]);
    const fallback = await h.call('/teacher/schedule');
    assert.equal(fallback.status, 200, JSON.stringify(fallback.data));
    assert.equal(fallback.data.timetable[0].organizationTimezone, 'Asia/Karachi');
    await h.query(`INSERT INTO organization_settings(organization_id,timezone) VALUES($1,'Europe/London')`, [h.ids.org]);
    const configured = await h.call('/teacher/schedule');
    assert.equal(configured.data.timetable[0].organizationTimezone, 'Europe/London');
    // Start (including roster sync's org-local "today") uses the configured zone:
    // Karachi wall-clock times are 5 hours ahead of London, so they are refused there...
    const london = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(london.status, 400, JSON.stringify(london.data));
    // ...and accepted in another UTC+5 zone without DST.
    await h.query(`UPDATE organization_settings SET timezone='Asia/Tashkent' WHERE organization_id=$1`, [h.ids.org]);
    const tashkent = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(tashkent.status, 201, JSON.stringify(tashkent.data));
  } finally { await h.close(); }
});
