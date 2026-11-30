// Single source of truth for class-session lifecycle SQL (FR-ATTEND-LIFECYCLE-003).
// Every caller passes a client that is already inside a transaction.
import { LATE_ARRIVAL_GRACE_MINUTES } from './attendance-session-policy.js';

export const MAX_CLASSES_PER_OFFERING = 16;
// Sessions in these states never happened as teaching; they do not consume the cap.
export const NON_COUNTING_STATES = ['rejected', 'deleted', 'cancelled'];

// Separate advisory-lock namespaces so ids of different kinds never share a lock.
export const LOCK_NAMESPACE = { teacher: 41001, offering: 41002, room: 41003, camera: 41004 };

// Initial evidence for a roster row: a student with no active face enrollment
// can never be matched by the camera, so the teacher sees why up front.
// Expects the student id as `ce.student_id`.
export const ROSTER_EVIDENCE_SQL = `CASE WHEN EXISTS (
    SELECT 1 FROM biometric_identity_records b
     WHERE b.person_id=ce.student_id AND b.enrollment_state='active' AND b.archived_at IS NULL
  ) THEN 'not_seen' ELSE 'face_unavailable' END`;

export async function lockResource(client, kind, id) {
  await client.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [LOCK_NAMESPACE[kind], String(id)]);
}

/**
 * Moves one active session to review. Manual stops and automatic expiry share
 * this path so the draft is identical regardless of which one runs first.
 * Accepted live matches become draft `present` (or `late` when first seen
 * more than LATE_ARRIVAL_GRACE_MINUTES after the actual start); everyone else
 * (`not_seen`, `uncertain`, `face_unavailable`) stays `unresolved` for the
 * teacher to decide (the schema forbids an unreviewed absent). Students
 * enrolled after the class started are added as unresolved.
 * Automatic expiry is recorded with no human actor (INV-AUDIT-001: the
 * system, not the teacher, ended the class).
 * Returns the closed session row, or null when it was not active.
 */
export async function closeClassSession(client, { sessionId, organizationId, actorUserId = null, automatic, teacherUserId = null }) {
  const closed = await client.query(
    `UPDATE class_sessions cs
        SET state='review',
            actual_end=CASE WHEN $3::boolean THEN cs.actual_end
                            ELSE GREATEST(LEAST(cs.actual_end, NOW()), cs.actual_start + interval '1 second') END,
            ended_by_user_id=CASE WHEN $3::boolean THEN cs.ended_by_user_id ELSE $4 END
      WHERE cs.id=$1 AND cs.organization_id=$2 AND cs.state='active'
        AND ($5::text IS NULL OR EXISTS(SELECT 1 FROM teachers t WHERE t.id=cs.teacher_id AND t.user_id=$5))
      RETURNING cs.id, cs.department_id, cs.offering_id, cs.started_by_user_id, cs.actual_start, cs.actual_end`,
    [sessionId, organizationId, automatic, actorUserId, teacherUserId],
  );
  if (closed.rowCount !== 1) return null;
  const session = closed.rows[0];
  await client.query(
    `UPDATE attendance_records SET status='late', updated_at=NOW()
      WHERE session_id=$1 AND evidence_status='live_match' AND status='unresolved'
        AND first_seen_at > $2::timestamptz + make_interval(mins => $3::int)`,
    [sessionId, session.actual_start, LATE_ARRIVAL_GRACE_MINUTES],
  );
  await client.query(
    `UPDATE attendance_records SET status='present', updated_at=NOW()
      WHERE session_id=$1 AND evidence_status='live_match' AND status='unresolved'`,
    [sessionId],
  );
  await client.query(
    `INSERT INTO attendance_records(session_id,student_id,status,evidence_status)
     SELECT $1, ce.student_id, 'unresolved', ${ROSTER_EVIDENCE_SQL}
       FROM course_enrollments ce
      WHERE ce.offering_id=$2 AND ce.dropped_at IS NULL
     ON CONFLICT (session_id, student_id) DO NOTHING`,
    [sessionId, session.offering_id],
  );
  await client.query(
    `INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason)
     VALUES($1,$2,$3,$4,'class_session',$5,$6::jsonb,$7)`,
    [organizationId, session.department_id, automatic ? null : (actorUserId || session.started_by_user_id),
      automatic ? 'AUTO_END_CLASS' : 'END_CLASS', sessionId,
      JSON.stringify(automatic ? { state: 'review', endedAutomatically: true, system: true } : { state: 'review', endedAutomatically: false }),
      automatic ? 'Scheduled session end time reached' : null],
  );
  return session;
}

/**
 * Closes every active session whose end time has passed, optionally limited
 * to sessions that would block a given teacher, room or camera. Used by the
 * periodic sweep and inside class start, so a finished class never blocks
 * the next one while waiting for the sweep.
 */
export async function expireFinishedSessions(client, { organizationId = null, teacherId = null, roomId = null, cameraId = null } = {}) {
  const scoped = Boolean(teacherId || roomId || cameraId);
  const due = await client.query(
    `SELECT id, organization_id FROM class_sessions
      WHERE state='active' AND actual_end <= NOW()
        AND ($1::text IS NULL OR organization_id=$1)
        AND (NOT $2::boolean OR teacher_id=$3::uuid OR actual_room_id=$4::uuid OR camera_id=$5::uuid)
      ORDER BY id FOR UPDATE`,
    [organizationId, scoped, teacherId, roomId, cameraId],
  );
  let closed = 0;
  for (const row of due.rows) {
    if (await closeClassSession(client, { sessionId: row.id, organizationId: row.organization_id, automatic: true })) closed += 1;
  }
  return closed;
}

/** Next class number (always unique) and whether the teaching cap is reached. */
export async function nextClassNumber(client, offeringId) {
  const result = await client.query(
    `SELECT COALESCE(MAX(class_number),0)::int + 1 AS "next",
            COUNT(*) FILTER (WHERE state <> ALL($2::text[]))::int AS "counted"
       FROM class_sessions WHERE offering_id=$1`,
    [offeringId, NON_COUNTING_STATES],
  );
  const { next, counted } = result.rows[0];
  return { classNumber: next, countedClasses: counted, capReached: counted >= MAX_CLASSES_PER_OFFERING };
}

/**
 * A room the published timetable gives to another course during the requested
 * window cannot be taken by an ad-hoc room or time change.
 */
export async function findTimetableRoomConflict(client, { organizationId, roomId, offeringId, actualDate, dayOfWeek, startTime, endTime }) {
  const conflict = await client.query(
    `SELECT COALESCE(custom.code, c.code) AS course_code, te.start_time::text AS start_time, te.end_time::text AS end_time
       FROM timetable_entries te
       JOIN course_offerings co ON co.id=te.offering_id AND co.archived_at IS NULL
       JOIN courses c ON c.id=co.course_id
       LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id
      WHERE te.organization_id=$1 AND te.room_id=$2 AND te.offering_id<>$3 AND te.archived_at IS NULL
        AND te.day_of_week=$5 AND $4::date >= te.effective_from AND (te.effective_until IS NULL OR $4::date <= te.effective_until)
        AND te.start_time < $7::time AND te.end_time > $6::time
      ORDER BY te.start_time LIMIT 1`,
    [organizationId, roomId, offeringId, actualDate, dayOfWeek, startTime, endTime],
  );
  return conflict.rows[0] || null;
}
