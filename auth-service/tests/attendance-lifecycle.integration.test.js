// FR-ATTEND-LIFECYCLE-003 / FR-ATTEND-START-001 against real PostgreSQL
// (PGlite with every backend migration). These cover the reliability issues
// found in the live-attendance review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance, insertActiveSession } from './helpers/attendance-db.js';
import {
  MAX_CLASSES_PER_OFFERING, closeClassSession, expireFinishedSessions, findTimetableRoomConflict, lockResource, nextClassNumber,
} from '../src/attendance-lifecycle.js';
import { expireFinishedClassSessions } from '../src/session-expiry.js';
import { LATE_ARRIVAL_GRACE_MINUTES } from '../src/attendance-session-policy.js';

async function fixture(options) {
  const database = await attendanceDatabase();
  const ids = await seedAttendance(database.query, options);
  return { ...database, ids };
}

const records = async (query, sessionId) => (await query(
  `SELECT student_id, status, evidence_status FROM attendance_records WHERE session_id=$1 ORDER BY student_id`, [sessionId])).rows;
const sessionRow = async (query, sessionId) => (await query(`SELECT * FROM class_sessions WHERE id=$1`, [sessionId])).rows[0];
const markSeen = (query, sessionId, studentId) => query(
  `UPDATE attendance_records SET evidence_status='live_match',best_similarity=0.8 WHERE session_id=$1 AND student_id=$2`, [sessionId, studentId]);

test('issue 1: stopping a class with unrecognized students succeeds and leaves them for review', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids);
  await markSeen(query, session, ids.students[0]);

  const closed = await closeClassSession(client, {
    sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', teacherUserId: 'teacher-user', automatic: false,
  });

  assert.ok(closed);
  const rows = await records(query, session);
  assert.equal(rows.find((row) => row.student_id === ids.students[0]).status, 'present');
  assert.deepEqual(rows.filter((row) => row.student_id !== ids.students[0]).map((row) => row.status), ['unresolved', 'unresolved']);
  const stored = await sessionRow(query, session);
  assert.equal(stored.state, 'review');
  assert.equal(stored.ended_by_user_id, 'teacher-user');
  const audit = await query(`SELECT action FROM tenant_audit_events WHERE target_id=$1`, [session]);
  assert.deepEqual(audit.rows.map((row) => row.action), ['END_CLASS']);
  // The teacher's explicit review is what the schema requires for an absent mark.
  await query(`UPDATE attendance_records SET status='absent',reviewed_by_user_id='teacher-user' WHERE session_id=$1 AND status='unresolved'`, [session]);
});

test('issue 2: manual stop and automatic expiry produce the same draft', async () => {
  const { query, client, ids } = await fixture();
  const manual = await insertActiveSession(query, ids, { classNumber: 1 });
  await markSeen(query, manual, ids.students[1]);
  await closeClassSession(client, { sessionId: manual, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });

  const automatic = await insertActiveSession(query, ids, { classNumber: 2, startOffset: '-2 hours', endOffset: '-1 minute', scheduledStart: '2026-03-02T09:00:00Z' });
  await markSeen(query, automatic, ids.students[1]);
  assert.equal(await expireFinishedSessions(client), 1);

  const shape = (rows) => rows.map(({ student_id, status }) => `${student_id}:${status}`);
  assert.deepEqual(shape(await records(query, automatic)), shape(await records(query, manual)));
  const audit = await query(`SELECT action, actor_user_id, after_values->>'system' AS system FROM tenant_audit_events WHERE target_id=$1`, [automatic]);
  // #19: automatic expiry is a system action, not the teacher's.
  assert.deepEqual(audit.rows, [{ action: 'AUTO_END_CLASS', actor_user_id: null, system: 'true' }]);
  assert.equal((await sessionRow(query, automatic)).state, 'review');
});

test('issue 2: the background sweep uses the shared path and is idempotent', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids, { startOffset: '-2 hours', endOffset: '-5 seconds' });
  const database = { connect: async () => client };
  assert.equal(await expireFinishedClassSessions(database), 1);
  assert.equal(await expireFinishedClassSessions(database), 0);
  assert.equal((await sessionRow(query, session)).state, 'review');
  assert.equal((await records(query, session)).every((row) => row.status === 'unresolved'), true);
});

test('issue 3: an expired class does not block the next class in its room', async () => {
  const { query, client, ids } = await fixture();
  await insertActiveSession(query, ids, { startOffset: '-2 hours', endOffset: '-3 seconds' });
  // Without the scoped expiry the partial unique index rejects the next class.
  await assert.rejects(insertActiveSession(query, ids, { teacherId: ids.coTeacher, classNumber: 2, scheduledStart: '2026-03-03T09:00:00Z' }),
    (error) => error.code === '23505' && error.constraint === 'class_sessions_one_active_room_idx');
  assert.equal(await expireFinishedSessions(client, { organizationId: ids.org, teacherId: ids.coTeacher, roomId: ids.room }), 1);
  await insertActiveSession(query, ids, { teacherId: ids.coTeacher, classNumber: 2, scheduledStart: '2026-03-03T09:00:00Z' });
});

test('issue 3: scoped expiry never closes a class that is still running', async () => {
  const { query, client, ids } = await fixture();
  const running = await insertActiveSession(query, ids);
  assert.equal(await expireFinishedSessions(client, { organizationId: ids.org, roomId: ids.room }), 0);
  assert.equal((await sessionRow(query, running)).state, 'active');
});

test('concurrency guard: one active class per room, teacher and camera', async () => {
  const { query, ids } = await fixture();
  await insertActiveSession(query, ids);
  await assert.rejects(insertActiveSession(query, ids, { roomId: ids.otherRoom, classNumber: 2, scheduledStart: '2026-03-04T09:00:00Z' }),
    (error) => error.constraint === 'class_sessions_one_active_teacher_idx');
  await assert.rejects(insertActiveSession(query, ids, { teacherId: ids.coTeacher, classNumber: 2, scheduledStart: '2026-03-04T09:00:00Z' }),
    (error) => error.constraint === 'class_sessions_one_active_room_idx');
});

test('recognition after stop cannot add evidence (same predicate as the backend)', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids);
  await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });
  const live = await query(`SELECT id FROM class_sessions WHERE id=$1 AND organization_id=$2 AND state='active' AND actual_end>NOW() FOR UPDATE`, [session, ids.org]);
  assert.equal(live.rowCount, 0);
});

test('issue 7: a co-teacher cannot stop a class another teacher is running', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids);
  const result = await closeClassSession(client, {
    sessionId: session, organizationId: ids.org, actorUserId: 'co-teacher-user', teacherUserId: 'co-teacher-user', automatic: false,
  });
  assert.equal(result, null);
  assert.equal((await sessionRow(query, session)).state, 'active');
});

test('stopping a class that started early keeps the end after the start', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids, { startOffset: '+4 minutes', endOffset: '+90 minutes' });
  assert.ok(await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false }));
  const stored = await sessionRow(query, session);
  assert.ok(new Date(stored.actual_end) > new Date(stored.actual_start));
});

test('issue 8: a student enrolled after the class started is on the review roster', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids);
  const late = randomUUID();
  await query(`INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number) VALUES($1,$2,$3,'student','Late','LATE-1')`, [late, ids.org, ids.department]);
  await query(`INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)`, [ids.offering, late]);
  await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });
  const added = (await records(query, session)).find((row) => row.student_id === late);
  // #11: no active face enrollment, so the camera could never have seen them.
  assert.deepEqual(added, { student_id: late, status: 'unresolved', evidence_status: 'face_unavailable' });
});

test('issue 5: rejected and deleted classes do not consume the 16-class limit', async () => {
  const { query, client, ids } = await fixture();
  for (let number = 1; number <= MAX_CLASSES_PER_OFFERING; number += 1) {
    const day = String(number).padStart(2, '0');
    const session = await insertActiveSession(query, ids, { classNumber: number, scheduledStart: `2026-04-${day}T09:00:00Z` });
    await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });
    if (number <= 2) {
      await query(`UPDATE class_sessions SET state='rejected',rejected_by_user_id='teacher-user',rejected_at=NOW(),rejection_reason='Test class only' WHERE id=$1`, [session]);
    }
  }
  const sequence = await nextClassNumber(client, ids.offering);
  assert.equal(sequence.classNumber, MAX_CLASSES_PER_OFFERING + 1); // numbers stay unique
  assert.equal(sequence.countedClasses, MAX_CLASSES_PER_OFFERING - 2);
  assert.equal(sequence.capReached, false);
});

test('issue 5: the limit is reached by 16 real classes', async () => {
  const { query, client, ids } = await fixture({ students: 1 });
  for (let number = 1; number <= MAX_CLASSES_PER_OFFERING; number += 1) {
    const session = await insertActiveSession(query, ids, { classNumber: number, scheduledStart: `2026-05-${String(number).padStart(2, '0')}T09:00:00Z` });
    await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });
  }
  assert.equal((await nextClassNumber(client, ids.offering)).capReached, true);
});

test('issue 4: a room the timetable gives another course is detected', async () => {
  const { query, client, ids } = await fixture();
  const otherCourse = randomUUID(); const otherOffering = randomUUID();
  await query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,'C2','Other')`, [otherCourse, ids.org, ids.department]);
  await query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`,
    [otherOffering, ids.org, ids.department, otherCourse, ids.semester, ids.coTeacher]);
  await query(`INSERT INTO timetable_entries(id,organization_id,department_id,offering_id,room_id,day_of_week,start_time,end_time,effective_from)
    VALUES($1,$2,$3,$4,$5,2,'11:00','12:30','2026-01-01')`, [randomUUID(), ids.org, ids.department, otherOffering, ids.otherRoom]);
  const base = { organizationId: ids.org, roomId: ids.otherRoom, offeringId: ids.offering, actualDate: '2026-03-03', dayOfWeek: 2 };

  const overlap = await findTimetableRoomConflict(client, { ...base, startTime: '10:00', endTime: '11:30' });
  assert.equal(overlap.course_code, 'C2');
  assert.equal(await findTimetableRoomConflict(client, { ...base, startTime: '09:30', endTime: '11:00' }), null); // touching is fine
  assert.equal(await findTimetableRoomConflict(client, { ...base, dayOfWeek: 3, startTime: '10:00', endTime: '11:30' }), null);
  assert.equal(await findTimetableRoomConflict(client, { ...base, offeringId: otherOffering, startTime: '10:00', endTime: '11:30' }), null);
  assert.equal(await findTimetableRoomConflict(client, { ...base, actualDate: '2025-12-30', startTime: '10:00', endTime: '11:30' }), null);
});

test('issue 9: namespaced advisory locks are accepted by PostgreSQL', async () => {
  const { client, ids } = await fixture({ students: 1 });
  await client.query('BEGIN');
  for (const [kind, id] of [['teacher', ids.teacher], ['offering', ids.offering], ['room', ids.room], ['camera', randomUUID()]]) {
    await lockResource(client, kind, id);
  }
  await client.query('COMMIT');
});

test('#17 a camera match first seen after the grace period is drafted late; on time stays present', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids, { startOffset: '-40 minutes' });
  const seenAt = (studentId, minutesAfterStart) => query(
    `UPDATE attendance_records ar SET evidence_status='live_match',best_similarity=0.8,first_seen_at=cs.actual_start+make_interval(mins => $3::int)
       FROM class_sessions cs WHERE cs.id=ar.session_id AND ar.session_id=$1 AND ar.student_id=$2`, [session, studentId, minutesAfterStart]);
  await seenAt(ids.students[0], 3);
  await seenAt(ids.students[1], LATE_ARRIVAL_GRACE_MINUTES + 5);
  await closeClassSession(client, { sessionId: session, organizationId: ids.org, actorUserId: 'teacher-user', automatic: false });
  const byStudent = new Map((await records(query, session)).map((row) => [row.student_id, row.status]));
  assert.equal(byStudent.get(ids.students[0]), 'present');
  assert.equal(byStudent.get(ids.students[1]), 'late');
  assert.equal(byStudent.get(ids.students[2]), 'unresolved');
});

test('#11 face_unavailable stays unresolved at close like not_seen', async () => {
  const { query, client, ids } = await fixture();
  const session = await insertActiveSession(query, ids);
  await query(`UPDATE attendance_records SET evidence_status='face_unavailable' WHERE session_id=$1 AND student_id=$2`, [session, ids.students[0]]);
  await closeClassSession(client, { sessionId: session, organizationId: ids.org, automatic: true });
  const row = (await records(query, session)).find((item) => item.student_id === ids.students[0]);
  assert.deepEqual(row, { student_id: ids.students[0], status: 'unresolved', evidence_status: 'face_unavailable' });
});

test('#19 the audit table refuses an actor-less event unless it is marked as a system action', async () => {
  const { query, ids } = await fixture({ students: 1 });
  await assert.rejects(query(`INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id,after_values)
    VALUES($1,NULL,'END_CLASS','class_session','x','{}'::jsonb)`, [ids.org]), (error) => error.code === '23514');
});
