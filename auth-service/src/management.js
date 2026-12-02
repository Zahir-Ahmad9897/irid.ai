import { MODULES, selectMembership, validateSubscriptionConfig } from './modules.js';
import { subscriptionLimitMessage, subscriptionLimitProblem } from './subscription-limits.js';
import { createAcademicRouter } from './academic-router.js';
import { createObeGovernanceRouter } from './obe-governance-router.js';
import { createIncidentRouter } from './incident-router.js';
import { createInvoiceRouter } from './invoice-router.js';
import { randomUUID } from 'node:crypto';
import { createSafeRouter as Router } from './safe-router.js';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth.js';
import { db } from './db.js';
import { withControlDatabase, withDatabaseScope } from './database-scope.js';
import { requiresAdminMfa } from './mfa-policy.js';
import { encryptCameraSecret } from './camera-secrets.js';
import { cameraAdapterState, cameraProcessingProfile, validateCameraInput } from './camera-policy.js';
import { announcementAudienceFor, announcementAudiencesFor, validateAnnouncementInput } from './announcement-policy.js';
import { administratorCanCorrect, teacherCanEdit } from './gradebook-policy.js';
import { permanentOrganizationDeletionDenied, validateOrganizationSuspension } from './organization-lifecycle.js';
import { OffboardingError, deleteOrganizationVectors, deleteOrphanedUsers, deleteTenantRows, exportOrganization, purgeProblem, validateOffboardingReason } from './organization-offboarding.js';
import { MAX_ACTIVE_SEMESTERS, canActivateSemester, canManageAcademicScheduling, canScheduleSemester, semesterTypeForLevel, validateCourseCustomization } from './academic-scheduling-policy.js';
import { eligibleTimetableRoomSql } from './timetable-room-policy.js';
import { TIMETABLE_WORKSPACE_MAX_BYTES, validateTimetableWorkspace, validateTimetableWorkspaceDraft } from './timetable-workspace-policy.js';
import { closeClassSession, expireFinishedSessions, findTimetableRoomConflict, lockResource, nextClassNumber, MAX_CLASSES_PER_OFFERING, ROSTER_EVIDENCE_SQL } from './attendance-lifecycle.js';
import { AttendanceSessionPolicyError, DEFAULT_ORGANIZATION_TIMEZONE, MAX_ATTENDANCE_REASON_LENGTH, assertRoomCameraReachable, attendanceReviewReason, attendanceTestingEnabled, selectAttendanceCamera, validateActiveClassWindow, validateActiveTeachingDay, validateScheduledWeekday, validateTeachingHours } from './attendance-session-policy.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[A-Z][A-Z0-9_-]{1,15}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function error(response, status, message) {
  return response.status(status).json({ error: { message } });
}

function validateAccount(body) {
  if (!body?.name?.trim()) return 'Administrator name is required.';
  if (!EMAIL.test(body?.email || '')) return 'A valid administrator email is required.';
  if (typeof body?.password !== 'string' || body.password.length < 12) return 'The initial password must contain at least 12 characters.';
  return null;
}

function teacherTimePreference(body) {
  const start = body?.preferredStart || null;
  const end = body?.preferredEnd || null;
  const priority = body?.preferencePriority || 'low';
  const validTime = (value) => /^([01]\d|2[0-3]):(00|30)$/.test(String(value || ''));
  if (Boolean(start) !== Boolean(end)) return { error: 'Preferred teaching time requires both a start and end.' };
  if (start && (!validTime(start) || !validTime(end) || start >= end)) return { error: 'Preferred teaching time must use a valid 30-minute start and end.' };
  if (!['low', 'medium', 'high', 'maximum'].includes(priority)) return { error: 'Preference priority must be low, medium, high, or maximum.' };
  return { start, end, priority };
}

async function actorFor(request) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session?.user) return null;
  const memberships = await db.query(
    `SELECT m.id AS "memberId", m.role, m."organizationId", o.name AS "organizationName",
            EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id = m."organizationId" AND e.module_key = 'security' AND e.status = 'active' AND e.starts_at <= NOW() AND (e.ends_at IS NULL OR e.ends_at > NOW())) AS "securityEnabled",
            EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id = m."organizationId" AND e.module_key = 'attendance_beta' AND e.status = 'active' AND e.starts_at <= NOW() AND (e.ends_at IS NULL OR e.ends_at > NOW())) AS "attendanceEnabled",
             EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id=m."organizationId" AND e.module_key='assessments' AND e.status='active' AND e.starts_at<=NOW() AND (e.ends_at IS NULL OR e.ends_at>NOW())) AS "assessmentsEnabled",
             EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id=m."organizationId" AND e.module_key='obe' AND e.status='active' AND e.starts_at<=NOW() AND (e.ends_at IS NULL OR e.ends_at>NOW())) AS "obeEnabled"
             ,EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id=m."organizationId" AND e.module_key='timetable' AND e.status='active' AND e.starts_at<=NOW() AND (e.ends_at IS NULL OR e.ends_at>NOW())) AS "timetableEnabled"
       FROM member m JOIN organization o ON o.id = m."organizationId" AND o.lifecycle_status = 'active'
      WHERE m."userId" = $1 ORDER BY m."createdAt"`,
    [session.user.id],
  );
  const selected = await db.query('SELECT organization_id FROM user_active_organizations WHERE user_id=$1', [session.user.id]);
  const active = selectMembership(memberships.rows, selected.rows[0]?.organization_id);
  const externalSubscription = session.user.role === 'user' && !memberships.rowCount
    ? (await db.query(`SELECT status,plan FROM external_timetable_subscriptions WHERE user_id=$1`, [session.user.id])).rows[0] || null
    : null;
  return { user: session.user, allMemberships: memberships.rows, memberships: session.user.role === 'super_admin' ? [] : (active ? [active] : []), activeOrganizationId: active?.organizationId || null, externalSubscription };
}

async function removeCreatedUser(userId) {
  try {
    await auth.api.removeUser({ body: { userId } });
  } catch {
    // The primary error is returned to the caller. A dangling account cannot sign in
    // because the session gate requires an authorized membership.
  }
}

async function academicActor(request) {
  const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin'].includes(item.role));
  // Enrollment uses the same catalog to resolve department and faculty metadata.
  // Security-enabled administrators must be able to load that catalog even when
  // academic scheduling modules are not subscribed.
  if (!membership || !(membership.securityEnabled || membership.attendanceEnabled || membership.assessmentsEnabled || membership.obeEnabled)) return null;
  if (['owner', 'org_admin'].includes(membership.role)) return { membership, departmentIds: null };
  const assigned = await db.query(
    `SELECT department_id::text AS id FROM department_admin_assignments WHERE member_id=$1`,
    [membership.memberId],
  );
  return { membership, departmentIds: assigned.rows.map((row) => row.id) };
}

async function academicSchedulingActor(request) {
  const membership = request.actor.memberships.find(canManageAcademicScheduling);
  if (!membership) return null;
  if (['owner', 'org_admin'].includes(membership.role)) return { membership, departmentIds: null };
  const assigned = await db.query(
    `SELECT department_id::text AS id FROM department_admin_assignments WHERE member_id=$1`,
    [membership.memberId],
  );
  return { membership, departmentIds: assigned.rows.map((row) => row.id) };
}

async function cameraActor(request) {
  const membership=request.actor.memberships.find((item)=>['owner','org_admin','department_admin'].includes(item.role));
  if(!membership||!membership.securityEnabled&&!membership.attendanceEnabled)return null;
  if(['owner','org_admin'].includes(membership.role))return{membership,departmentIds:null};
  const assigned=await db.query(`SELECT department_id::text id FROM department_admin_assignments WHERE member_id=$1`,[membership.memberId]);
  return{membership,departmentIds:assigned.rows.map((row)=>row.id)};
}

function hasTimetableProductAccess(actor) {
  return actor.externalSubscription?.status === 'active'
    || actor.memberships.some((membership) => membership.timetableEnabled);
}

async function notifyDepartmentCameraChange(client, scope, departmentId, cameraId, message) {
  if (!departmentId || !['owner', 'org_admin'].includes(scope.membership.role)) return;
  await client.query(
    `INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id)
     SELECT $1,m."userId",'CAMERA_ADMIN_CHANGE',$2,'camera',$3
       FROM department_admin_assignments a
       JOIN member m ON m.id=a.member_id AND m.role='department_admin'
      WHERE a.department_id=$4 AND m."organizationId"=$1`,
    [scope.membership.organizationId, message, cameraId, departmentId],
  );
}

async function transitionExpiredTeacherSessions(organizationId, teacherUserId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const teachers = await client.query('SELECT id FROM teachers WHERE organization_id=$1 AND user_id=$2', [organizationId, teacherUserId]);
    let closed = 0;
    for (const teacher of teachers.rows) closed += await expireFinishedSessions(client, { organizationId, teacherId: teacher.id });
    await client.query('COMMIT');
    return closed;
  } catch (cause) {
    await client.query('ROLLBACK');
    throw cause;
  } finally {
    client.release();
  }
}

async function syncActiveTeacherCourseAssignments(client, { organizationId, teacherId, primaryCourseIds, secondaryCourseIds, activeCourseIds }) {
  const enrolled = [...new Set([...primaryCourseIds, ...secondaryCourseIds])];
  const selected = [...new Set(activeCourseIds || [])];
  if (selected.some((courseId) => !enrolled.includes(courseId))) throw new Error('Only an enrolled teacher course can be activated.');
  await client.query(`UPDATE teacher_course_assignments SET archived_at=NOW() WHERE organization_id=$1 AND teacher_id=$2 AND archived_at IS NULL`, [organizationId, teacherId]);
  if (!selected.length) return 0;
  const resolved = await client.query(
    `SELECT c.id::text AS course_id,active.id::text AS semester_id
       FROM courses c
       JOIN academic_semesters active ON active.id=c.active_semester_id
        AND active.organization_id=c.organization_id AND active.department_id=c.department_id
        AND active.is_active AND active.archived_at IS NULL
      WHERE c.organization_id=$1 AND c.id=ANY($2::uuid[]) AND c.archived_at IS NULL`,
    [organizationId, selected],
  );
  for (const assignment of resolved.rows) {
    const role = primaryCourseIds.includes(assignment.course_id) ? 'primary' : 'secondary';
    await client.query(
      `INSERT INTO teacher_course_assignments(organization_id,teacher_id,course_id,semester_id,role,archived_at)
       VALUES($1,$2,$3,$4,$5,NULL)
       ON CONFLICT(teacher_id,course_id,semester_id) DO UPDATE SET role=EXCLUDED.role,archived_at=NULL,created_at=NOW()`,
      [organizationId, teacherId, assignment.course_id, assignment.semester_id, role],
    );
  }
  return resolved.rowCount;
}

async function syncTeacherSectionAssignments(client, { organizationId, teacherId, sectionAssignments, selectedCourseIds }) {
  if (!Array.isArray(sectionAssignments)) return;
  await client.query(`UPDATE course_section_assignments SET archived_at=NOW() WHERE organization_id=$1 AND teacher_id=$2 AND archived_at IS NULL`, [organizationId, teacherId]);
  const assignments = sectionAssignments;
  for (const item of assignments) {
    if (!selectedCourseIds.includes(item.courseId) || !item.sectionId) throw new Error('A section assignment must belong to one of the selected teacher courses.');
    const valid = await client.query(
      `SELECT section.department_id
         FROM academic_sections section
         JOIN academic_semesters active ON active.id=section.semester_id AND active.is_active AND active.archived_at IS NULL
         JOIN courses course ON course.id=$1 AND course.organization_id=section.organization_id AND course.archived_at IS NULL
         JOIN academic_semesters template ON template.id=course.semester_id
        WHERE section.id=$2 AND section.organization_id=$3 AND section.archived_at IS NULL
          AND active.department_id=course.department_id AND active.academic_level=template.academic_level`,
      [item.courseId,item.sectionId,organizationId],
    );
    if (valid.rowCount !== 1) throw new Error('The selected section does not match the course active semester.');
    await client.query(
      `INSERT INTO course_section_assignments(organization_id,department_id,course_id,section_id,teacher_id,archived_at)
       VALUES($1,$2,$3,$4,$5,NULL)
       ON CONFLICT(course_id,section_id) DO UPDATE SET teacher_id=EXCLUDED.teacher_id,department_id=EXCLUDED.department_id,organization_id=EXCLUDED.organization_id,archived_at=NULL,created_at=NOW()`,
      [organizationId,valid.rows[0].department_id,item.courseId,item.sectionId,teacherId],
    );
  }
}

async function syncOfferingRoster(client, offeringId) {
  const result = await client.query(
    `INSERT INTO course_enrollments(offering_id,student_id,dropped_at)
     SELECT offering.id,student.id,NULL
       FROM course_offerings offering
       JOIN academic_semesters semester ON semester.id=offering.semester_id
       LEFT JOIN organization_settings os ON os.organization_id=offering.organization_id
       CROSS JOIN LATERAL (SELECT (NOW() AT TIME ZONE COALESCE(os.timezone,$2))::date AS today) org_local
       JOIN people student ON student.organization_id=offering.organization_id
        AND student.department_id=offering.department_id
        AND student.person_type='student'
        AND student.enrollment_status='enrolled'
        AND student.archived_at IS NULL
      WHERE offering.id=$1 AND offering.archived_at IS NULL
        AND (
          (student.enrollment_year IS NOT NULL AND
            (EXTRACT(YEAR FROM org_local.today)::int-student.enrollment_year)*2
              + CASE WHEN EXTRACT(MONTH FROM org_local.today)>=8 THEN 1 ELSE 0 END
              + CASE WHEN student.intake_term='spring' THEN 1 ELSE 0 END
            = semester.academic_level)
          OR (student.enrollment_year IS NULL AND student.semester_id=offering.semester_id)
        )
     ON CONFLICT(offering_id,student_id) DO UPDATE SET dropped_at=NULL`,
    [offeringId, DEFAULT_ORGANIZATION_TIMEZONE],
  );
  return result.rowCount;
}

// Teacher review/finalize: applies the server-side reason rule and captures
// before-values for the audit trail. Locks the roster rows it reads.
async function planAttendanceReview(client, sessionId, records) {
  const current = await client.query(
    `SELECT ar.student_id::text AS student_id, ar.status, ar.evidence_status, ar.review_reason, ar.reviewed_by_user_id,
            p.name, p.registration_number
       FROM attendance_records ar JOIN people p ON p.id=ar.student_id
      WHERE ar.session_id=$1 FOR UPDATE OF ar`,
    [sessionId],
  );
  const byStudent = new Map(current.rows.map((row) => [row.student_id, row]));
  const planned = [];
  for (const item of records) {
    const row = byStudent.get(String(item.studentId));
    if (!row) return { problem: { status: 409, rule: 'not_on_roster', studentId: item.studentId ?? null, message: 'A submitted student is not on this class roster. Reload the review and try again.' } };
    const label = row.registration_number ? `${row.name} (${row.registration_number})` : row.name;
    const decision = attendanceReviewReason(item, row, label);
    if (decision.error) return { problem: { status: 400, rule: decision.rule, studentId: row.student_id, message: decision.error } };
    planned.push({ studentId: row.student_id, status: item.status, reason: decision.reason, before: { status: row.status, evidenceStatus: row.evidence_status, reason: row.review_reason } });
  }
  return { planned };
}

function attendanceProblem(response, problem) {
  return response.status(problem.status).json({ error: { message: problem.message, studentId: problem.studentId, rule: problem.rule } });
}

function attendanceReviewAudit(planned) {
  return {
    before: JSON.stringify({ records: planned.map(({ studentId, before }) => ({ studentId, ...before })) }),
    after: JSON.stringify({ records: planned.map(({ studentId, status, reason }) => ({ studentId, status, reason })) }),
  };
}

// FR-TIMETABLE-VERSION-001: newest applied timetables kept per organization.
// A version whose entries are still live is never pruned.
export const TIMETABLE_VERSIONS_KEPT = 50;
const APPLY_SAFE_MESSAGES = ['A generated course, teacher, room, qualification or sharing approval changed. Generate again.','A generated session is outside your assigned department scope.','A generated session is outside the semester active teaching days.','A generated section changed. Refresh and generate again.','Stop active classes in the selected departments before replacing their timetable.'];
const STALE_VERSION_MESSAGES = new Set([APPLY_SAFE_MESSAGES[0], APPLY_SAFE_MESSAGES[2], APPLY_SAFE_MESSAGES[3]]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Exactly the fields an apply reads, so a stored version restores the same rows.
function versionRow(item) {
  return {
    courseId: String(item?.courseId || ''), semesterId: String(item?.semesterId || ''), departmentId: String(item?.departmentId || ''),
    teacherId: String(item?.teacherId || ''), teacherIds: Array.isArray(item?.teacherIds) ? item.teacherIds.map(String).slice(0, 20) : [],
    roomId: String(item?.roomId || ''), sectionIds: Array.isArray(item?.sectionIds) ? item.sectionIds.map(String).slice(0, 50) : [],
    dayOfWeek: Number(item?.dayOfWeek), startTime: String(item?.startTime || ''), endTime: String(item?.endTime || ''),
  };
}

/**
 * Replace the target departments' live timetable with `sessions` inside the
 * caller's transaction and record the result as one timetable version.
 * Throws on any validation failure so the caller rolls everything back.
 */
// FR-TIMETABLE-NOTIFY-001: each teacher account's weekly classes in the given
// entries (lead or co-teacher), as a comparable signature plus a class count.
async function teacherTimetableSignatures(client, organizationId, condition, value) {
  const result = await client.query(`SELECT user_id, COUNT(*)::int AS classes, string_agg(slot, ',' ORDER BY slot) AS signature
    FROM (SELECT DISTINCT t.user_id, te.id, concat_ws('|', co.course_id, te.section_id, te.room_id, te.day_of_week, te.start_time, te.end_time) AS slot
      FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id
      JOIN teachers t ON t.organization_id=te.organization_id AND t.user_id IS NOT NULL
        AND (t.id=co.teacher_id OR EXISTS (SELECT 1 FROM course_offering_teachers cot WHERE cot.offering_id=co.id AND cot.teacher_id=t.id))
      WHERE te.organization_id=$1 AND ${condition}) slots
    GROUP BY user_id`, [organizationId, value]);
  return new Map(result.rows.map((row) => [row.user_id, row]));
}

// Notify only teachers whose own classes changed, in the same transaction as
// the apply, so a rolled-back apply sends nothing.
async function notifyTimetableTeachers(client, organizationId, versionId, before, after) {
  let notified = 0;
  for (const userId of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(userId);
    const next = after.get(userId);
    if (previous?.signature === next?.signature) continue;
    const message = next
      ? `A new timetable was applied. You now teach ${next.classes} class${next.classes === 1 ? '' : 'es'} a week. Open My teaching schedule to see your days, times and rooms.`
      : 'A new timetable was applied and it has no classes for you. Contact your department administrator if this is unexpected.';
    await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'TIMETABLE_UPDATED',$3,'timetable_version',$4)`,
      [organizationId, userId, message, versionId]);
    notified += 1;
  }
  return notified;
}

async function applyTimetableSessions(client, actorScope, actorUserId, sessions, { source = 'generated', restoredFrom = null } = {}) {
  const organizationId = actorScope.membership.organizationId;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`apply-timetable:${organizationId}`]);
  const targetDepartmentIds = [...new Set(sessions.map((item) => String(item.departmentId || '')))];
  if (targetDepartmentIds.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    || (actorScope.departmentIds && targetDepartmentIds.some((id) => !actorScope.departmentIds.includes(id)))) {
    throw new Error('A generated session is outside your assigned department scope.');
  }
  const activeClass = await client.query(
    `SELECT 1 FROM class_sessions WHERE organization_id=$1 AND department_id=ANY($2::uuid[]) AND state='active' LIMIT 1`,
    [organizationId, targetDepartmentIds],
  );
  if (activeClass.rowCount) throw new Error('Stop active classes in the selected departments before replacing their timetable.');
  const versionId = randomUUID();
  const teachersBefore = await teacherTimetableSignatures(client, organizationId, 'te.department_id=ANY($2::uuid[]) AND te.archived_at IS NULL', targetDepartmentIds);
  await client.query(`INSERT INTO timetable_versions(id,organization_id,department_ids,source,restored_from,created_by,entry_count,sessions)
    VALUES($1,$2,$3::uuid[],$4,$5,$6,0,$7::jsonb)`, [versionId,organizationId,targetDepartmentIds,source,restoredFrom,actorUserId,JSON.stringify(sessions.map(versionRow))]);
  const replaced = await client.query(
    `UPDATE timetable_entries SET archived_at=NOW()
      WHERE organization_id=$1 AND department_id=ANY($2::uuid[]) AND archived_at IS NULL
    RETURNING id`,
    [organizationId, targetDepartmentIds],
  );
  const settings = (await client.query(`SELECT day_start::text,day_end::text,break_start::text,break_duration_minutes FROM organization_settings WHERE organization_id=$1`, [organizationId])).rows[0]
    || { day_start: '08:00', day_end: '17:00', break_start: '13:00', break_duration_minutes: 60 };
  let entriesCreated = 0;
  const offeringCache = new Map();
  for (const item of sessions) {
    const dayOfWeek = Number(item.dayOfWeek);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) throw new AttendanceSessionPolicyError('A generated session has an invalid weekday.');
    validateTeachingHours({ actualStartTime: item.startTime, actualEndTime: item.endTime, dayStart: settings.day_start, dayEnd: settings.day_end, breakStart: settings.break_start, breakDurationMinutes: settings.break_duration_minutes });
    const resource = await client.query(`SELECT c.id::text course_id,s.id::text semester_id,s.department_id::text department_id,s.starts_on,s.ends_on,s.active_weekdays,
        t.id::text teacher_id,r.id::text room_id
      FROM courses c JOIN academic_semesters s ON s.id=$2 AND s.organization_id=c.organization_id AND s.is_active AND s.archived_at IS NULL
      JOIN teachers t ON t.id=$3 AND t.organization_id=c.organization_id AND t.archived_at IS NULL
      JOIN teacher_course_qualifications q ON q.teacher_id=t.id AND q.course_id=c.id
      JOIN rooms r ON r.id=$4 AND r.organization_id=c.organization_id AND r.archived_at IS NULL
      WHERE c.id=$1 AND c.organization_id=$5 AND c.archived_at IS NULL
        AND ${eligibleTimetableRoomSql}`,
      [item.courseId,item.semesterId,item.teacherId,item.roomId,organizationId]);
    if (resource.rowCount !== 1) throw new Error('A generated course, teacher, room, qualification or sharing approval changed. Generate again.');
    const row = resource.rows[0];
    const teacherIds = [...new Set([row.teacher_id,...(Array.isArray(item.teacherIds) ? item.teacherIds.map(String) : [])])];
    const qualifiedTeachers = await client.query(`SELECT t.id::text FROM teachers t JOIN teacher_course_qualifications q ON q.teacher_id=t.id AND q.course_id=$2 WHERE t.organization_id=$1 AND t.id=ANY($3::uuid[]) AND t.archived_at IS NULL`, [organizationId,row.course_id,teacherIds]);
    if (qualifiedTeachers.rowCount !== teacherIds.length) throw new Error('A generated course, teacher, room, qualification or sharing approval changed. Generate again.');
    if (actorScope.departmentIds && !actorScope.departmentIds.includes(row.department_id)) throw new Error('A generated session is outside your assigned department scope.');
    if (!(row.active_weekdays || []).map(Number).includes(dayOfWeek)) throw new Error('A generated session is outside the semester active teaching days.');
    const offeringKey = `${row.course_id}:${row.semester_id}:${row.teacher_id}`;
    let offeringId = offeringCache.get(offeringKey);
    if (!offeringId) {
      const existing = await client.query(`SELECT id::text FROM course_offerings WHERE organization_id=$1 AND course_id=$2 AND semester_id=$3 AND teacher_id=$4 AND archived_at IS NULL`, [organizationId,row.course_id,row.semester_id,row.teacher_id]);
      offeringId = existing.rows[0]?.id || randomUUID();
      if (!existing.rowCount) await client.query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`, [offeringId,organizationId,row.department_id,row.course_id,row.semester_id,row.teacher_id]);
      await client.query(`DELETE FROM course_offering_teachers WHERE offering_id=$1`, [offeringId]);
      for (const assignedTeacherId of teacherIds) await client.query(`INSERT INTO course_offering_teachers(offering_id,teacher_id,role) VALUES($1,$2,$3)`, [offeringId,assignedTeacherId,assignedTeacherId===row.teacher_id?'lead':'co_teacher']);
      await syncOfferingRoster(client, offeringId);
      offeringCache.set(offeringKey, offeringId);
    }
    const submittedSections = Array.isArray(item.sectionIds) && item.sectionIds.length ? [...new Set(item.sectionIds.map(String))] : [`${row.semester_id}:A`];
    for (const submittedSection of submittedSections) {
      const section = submittedSection === `${row.semester_id}:A`
        ? await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A') ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL RETURNING id::text`, [randomUUID(),organizationId,row.department_id,row.semester_id])
        : await client.query(`SELECT id::text FROM academic_sections WHERE id=$1 AND organization_id=$2 AND department_id=$3 AND semester_id=$4 AND archived_at IS NULL`, [submittedSection,organizationId,row.department_id,row.semester_id]);
      if (section.rowCount !== 1) throw new Error('A generated section changed. Refresh and generate again.');
      const conflict = await client.query(`SELECT COALESCE(custom.code,c.code) course_code,te.start_time::text,te.end_time::text,r.code room_code,
          CASE WHEN te.section_id=$7 THEN 'section' WHEN te.room_id=$5 THEN 'room' ELSE 'teacher' END conflict_type
        FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id JOIN courses c ON c.id=co.course_id
        LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN rooms r ON r.id=te.room_id
        WHERE te.organization_id=$1 AND te.day_of_week=$2 AND te.archived_at IS NULL AND te.start_time<$4::time AND te.end_time>$3::time
          AND (te.section_id=$7 OR ((co.id<>$8 OR te.start_time<>$3::time OR te.end_time<>$4::time)
            AND (te.room_id=$5 OR co.teacher_id=ANY($6::uuid[]) OR EXISTS(SELECT 1 FROM course_offering_teachers cot WHERE cot.offering_id=co.id AND cot.teacher_id=ANY($6::uuid[]))))) LIMIT 1`,
        [organizationId,dayOfWeek,item.startTime,item.endTime,row.room_id,teacherIds,section.rows[0].id,offeringId]);
      if (conflict.rowCount) { const found=conflict.rows[0]; throw new Error(`Cannot apply ${item.courseId} on weekday ${dayOfWeek} at ${item.startTime}-${item.endTime}: its ${found.conflict_type} conflicts with ${found.course_code} at ${String(found.start_time).slice(0,5)}-${String(found.end_time).slice(0,5)} in ${found.room_code}. Edit or regenerate this slot.`); }
      const entryId = randomUUID();
      await client.query(`INSERT INTO timetable_entries(id,organization_id,department_id,offering_id,section_id,room_id,day_of_week,start_time,end_time,effective_from,effective_until,version_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [entryId,organizationId,row.department_id,offeringId,section.rows[0].id,row.room_id,dayOfWeek,item.startTime,item.endTime,row.starts_on,row.ends_on,versionId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES($1,$2,$3,$6,'timetable_entry',$4,$5::jsonb)`, [organizationId,row.department_id,actorUserId,entryId,JSON.stringify({ versionId,offeringId,courseId:row.course_id,semesterId:row.semester_id,teacherId:row.teacher_id,roomId:row.room_id,sectionId:section.rows[0].id,dayOfWeek,startTime:item.startTime,endTime:item.endTime }),source === 'restored' ? 'RESTORE_TIMETABLE_VERSION' : 'APPLY_GENERATED_TIMETABLE']);
      entriesCreated += 1;
    }
  }
  await client.query(`UPDATE timetable_versions SET entry_count=$2 WHERE id=$1`, [versionId, entriesCreated]);
  await client.query(`DELETE FROM timetable_versions v WHERE v.organization_id=$1
      AND v.id IN (SELECT id FROM timetable_versions WHERE organization_id=$1 ORDER BY created_at DESC OFFSET $2)
      AND NOT EXISTS (SELECT 1 FROM timetable_entries te WHERE te.version_id=v.id AND te.archived_at IS NULL)`,
    [organizationId, TIMETABLE_VERSIONS_KEPT]);
  const teachersAfter = await teacherTimetableSignatures(client, organizationId, 'te.version_id=$2', versionId);
  const teachersNotified = await notifyTimetableTeachers(client, organizationId, versionId, teachersBefore, teachersAfter);
  return { versionId, entriesCreated, entriesReplaced: replaced.rowCount, offeringsAssigned: offeringCache.size, teachersNotified };
}

function applyFailure(response, cause, { restoring = false } = {}) {
  if (cause instanceof AttendanceSessionPolicyError) return error(response, 400, cause.message);
  if (restoring && STALE_VERSION_MESSAGES.has(cause?.message)) {
    return error(response, 409, 'This version no longer matches the current courses, teachers, rooms, sections or semester days, so it cannot be restored. Generate a new timetable instead.');
  }
  const actionableConflict = typeof cause?.message === 'string' && cause.message.startsWith('Cannot apply ') && cause.message.length < 500;
  return error(response, 409, APPLY_SAFE_MESSAGES.includes(cause?.message) || actionableConflict ? cause.message
    : restoring ? 'The timetable version could not be restored atomically. Nothing was changed.'
      : 'The generated timetable could not be applied atomically. No slots were saved.');
}

export function createManagementRouter() {
  const attendanceTestingMode = attendanceTestingEnabled();
  const router = Router();

  router.use(async (request, response, next) => {
    try {
      request.actor = await withControlDatabase(() => actorFor(request));
      if (!request.actor) return error(response, 401, 'Authentication required.');
      if (request.path !== '/context' && requiresAdminMfa(request.actor.user, request.actor.memberships[0]) && !request.actor.user.twoFactorEnabled) {
        return error(response, 403, 'Set up two-factor authentication in account security before using protected tools.');
      }
      if (request.actor.user.role === 'super_admin') return withControlDatabase(next);
      if (request.actor.activeOrganizationId) return withDatabaseScope(request.actor.activeOrganizationId, next);
      next();
    } catch {
      return error(response, 503, 'Authorization service is unavailable.');
    }
  });

  router.use((request,response,next) => {
    const membership=request.actor.memberships[0];
    const path=request.path;
    const field=path.includes('/gradebook/') ? 'assessmentsEnabled'
      : path.startsWith('/teacher/sessions/') || /^\/academic\/sessions\//.test(path) ? 'attendanceEnabled' : null;
    if(field && !membership?.[field]) return error(response,403,'This module is not active.');
    next();
  });
  router.use(createIncidentRouter());
  router.use(createAcademicRouter());
  router.use(createObeGovernanceRouter());
  router.use(createInvoiceRouter());

  router.get('/context', (request, response) => {
    const { user, memberships, externalSubscription } = request.actor;
    if (user.role !== 'super_admin' && memberships.length === 0 && externalSubscription?.status !== 'active') {
      return error(response, 403, 'This account has not been provisioned for administrative access.');
    }
    return response.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role || 'user' },
      memberships, allMemberships: request.actor.allMemberships, activeOrganizationId: request.actor.activeOrganizationId,
      externalTimetable: externalSubscription ? { enabled: externalSubscription.status === 'active', plan: externalSubscription.plan } : null,
    });
  });

  const EMPTY_TIMETABLE_WORKSPACE = Object.freeze({ departments: [], semesters: [], sections: [], courses: [], teachers: [], assignments: [], rooms: [], daySettings: { dayStart: '08:00', dayEnd: '17:00', breakStart: '13:00', breakDurationMinutes: 60 } });
  const isoOrNull = (value) => (value ? new Date(value).toISOString() : null);

  router.get('/timetable/workspace', async (request, response) => {
    if (!hasTimetableProductAccess(request.actor)) return error(response, 403, 'An active timetable subscription is required.');
    try {
      const result = await db.query(`SELECT workspace,updated_at AS "updatedAt" FROM external_timetable_workspaces WHERE user_id=$1`, [request.actor.user.id]);
      const row = result.rows[0];
      const workspace = row?.workspace || EMPTY_TIMETABLE_WORKSPACE;
      return response.json({ workspace, updatedAt: row?.updatedAt || null, validation: validateTimetableWorkspace(workspace) });
    } catch {
      return error(response, 503, 'The timetable workspace could not be loaded. Try again shortly.');
    }
  });

  // FR-TIMETABLE-002: the workspace is a per-account draft. Saves accept
  // incomplete records (autosave while the client types) and report the
  // completeness result as advisory `validation`; generation enforces it.
  // `expectedUpdatedAt` provides optimistic concurrency so a second tab or
  // device cannot silently overwrite newer work (409 returns the live copy).
  router.put('/timetable/workspace', async (request, response) => {
    if (!hasTimetableProductAccess(request.actor)) return error(response, 403, 'An active timetable subscription is required.');
    const workspace = request.body?.workspace;
    const draftError = validateTimetableWorkspaceDraft(workspace);
    if (draftError) return error(response, 400, draftError);
    const encoded = JSON.stringify(workspace);
    if (Buffer.byteLength(encoded, 'utf8') > TIMETABLE_WORKSPACE_MAX_BYTES) return error(response, 413, 'The timetable workspace is too large. Remove unused records before saving.');
    const hasExpectation = Object.prototype.hasOwnProperty.call(request.body || {}, 'expectedUpdatedAt');
    const expectedUpdatedAt = hasExpectation ? isoOrNull(request.body.expectedUpdatedAt) : undefined;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT workspace,updated_at AS "updatedAt" FROM external_timetable_workspaces WHERE user_id=$1 FOR UPDATE`, [request.actor.user.id]);
      const currentUpdatedAt = isoOrNull(current.rows[0]?.updatedAt);
      if (hasExpectation && currentUpdatedAt !== expectedUpdatedAt) {
        await client.query('ROLLBACK');
        return response.status(409).json({
          error: { code: 'workspace_conflict', message: 'This workspace was saved from another tab or device after you loaded it. Review the latest copy before saving again.' },
          workspace: current.rows[0]?.workspace || EMPTY_TIMETABLE_WORKSPACE,
          updatedAt: current.rows[0]?.updatedAt || null,
        });
      }
      const saved = await client.query(`INSERT INTO external_timetable_workspaces(user_id,workspace,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(user_id) DO UPDATE SET workspace=EXCLUDED.workspace,updated_at=NOW() RETURNING updated_at AS "updatedAt"`, [request.actor.user.id, encoded]);
      await client.query('COMMIT');
      return response.json({ saved: true, updatedAt: saved.rows[0].updatedAt, validation: validateTimetableWorkspace(workspace) });
    } catch {
      await client.query('ROLLBACK').catch(() => {});
      return error(response, 503, 'The timetable workspace could not be saved. Your changes are kept in this browser; try again shortly.');
    } finally {
      client.release();
    }
  });

  router.get('/external-timetable-clients', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const clients = await db.query(`SELECT u.id,u.name,u.email,s.status,s.plan,s.created_at AS "createdAt",w.updated_at AS "workspaceUpdatedAt" FROM external_timetable_subscriptions s JOIN "user" u ON u.id=s.user_id LEFT JOIN external_timetable_workspaces w ON w.user_id=s.user_id WHERE s.status<>'pending' ORDER BY s.created_at DESC`);
    return response.json({ clients: clients.rows });
  });

  router.get('/signup-requests', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Platform-owner access required.');
    const result = await db.query(
      `SELECT r.id,r.account_type AS "accountType",r.status,r.requested_plan AS "requestedPlan",
              r.created_at AS "createdAt",u.name,u.email,o.name AS "organizationName",o.slug AS "organizationSlug"
         FROM public_signup_requests r
         JOIN "user" u ON u.id=r.user_id
         LEFT JOIN organization o ON o.id=r.organization_id
        ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END,r.created_at DESC`,
    );
    return response.json({ requests: result.rows });
  });

  router.post('/signup-requests/:requestId/review', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Platform-owner access required.');
    const decision = request.body?.decision;
    const plan = request.body?.plan || 'alpha';
    const note = String(request.body?.note || '').trim();
    const modules = Array.isArray(request.body?.modules)
      ? [...new Set(request.body.modules.filter((moduleKey) => MODULES.includes(moduleKey)))]
      : [];
    if (!['approve', 'reject'].includes(decision)) return error(response, 400, 'Choose approve or reject.');
    if (!['alpha','beta','gamma','sigma'].includes(plan)) return error(response, 400, 'Select a valid subscription plan.');
    if (note && (note.length < 3 || note.length > 500)) return error(response, 400, 'Review note must contain 3 to 500 characters.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const signup = await client.query(`SELECT * FROM public_signup_requests WHERE id=$1 FOR UPDATE`, [request.params.requestId]);
      if (!signup.rowCount) { await client.query('ROLLBACK'); return error(response, 404, 'Signup request not found.'); }
      const row = signup.rows[0];
      if (row.status !== 'pending') { await client.query('ROLLBACK'); return error(response, 409, 'This signup request has already been reviewed.'); }
      const approved = decision === 'approve';
      await client.query(
        `UPDATE public_signup_requests SET status=$1,requested_plan=$2,reviewed_by_user_id=$3,review_note=$4,reviewed_at=NOW() WHERE id=$5`,
        [approved ? 'approved' : 'rejected', plan, request.actor.user.id, note || null, row.id],
      );
      if (row.account_type === 'external_user') {
        await client.query(
          `UPDATE external_timetable_subscriptions SET status=$1,plan=$2,changed_by_user_id=$3,changed_at=NOW() WHERE user_id=$4`,
          [approved ? 'active' : 'rejected', plan, request.actor.user.id, row.user_id],
        );
        await client.query(
          `INSERT INTO external_timetable_subscription_audit(user_id,actor_user_id,previous_status,new_status) VALUES($1,$2,'pending',$3)`,
          [row.user_id, request.actor.user.id, approved ? 'active' : 'rejected'],
        );
      } else {
        await client.query(
          `UPDATE organization SET lifecycle_status=$1,lifecycle_changed_at=NOW(),lifecycle_changed_by_user_id=$2 WHERE id=$3`,
          [approved ? 'active' : 'rejected', request.actor.user.id, row.organization_id],
        );
        if (approved) {
          const enabledModules = modules.length ? modules : ['timetable'];
          await client.query(
            `UPDATE organization_entitlements SET status=CASE WHEN module_key=ANY($1::text[]) THEN 'active' ELSE 'suspended' END,changed_by_user_id=$2,changed_at=NOW() WHERE organization_id=$3`,
            [enabledModules, request.actor.user.id, row.organization_id],
          );
        }
      }
      if (approved) await client.query(`UPDATE "user" SET banned=FALSE WHERE id=$1`, [row.user_id]);
      await client.query('COMMIT');
      return response.json({ reviewed: true, status: approved ? 'approved' : 'rejected' });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The signup request could not be reviewed safely.');
    } finally { client.release(); }
  });

  router.put('/external-timetable-clients/:userId/subscription', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const status = request.body?.status;
    const plan = request.body?.plan;
    if (!['active','suspended'].includes(status) || !['alpha','beta','gamma','sigma'].includes(plan)) return error(response, 400, 'Select a valid status and plan.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query(`SELECT status FROM external_timetable_subscriptions WHERE user_id=$1 FOR UPDATE`, [request.params.userId]);
      if (!previous.rowCount) { await client.query('ROLLBACK'); return error(response, 404, 'External timetable client not found.'); }
      await client.query(`UPDATE external_timetable_subscriptions SET status=$1,plan=$2,changed_by_user_id=$3,changed_at=NOW() WHERE user_id=$4`, [status,plan,request.actor.user.id,request.params.userId]);
      await client.query(`INSERT INTO external_timetable_subscription_audit(user_id,actor_user_id,previous_status,new_status) VALUES($1,$2,$3,$4)`, [request.params.userId,request.actor.user.id,previous.rows[0].status,status]);
      await client.query('COMMIT');
      return response.json({ updated: true, status, plan });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'The external subscription could not be updated.'); }
    finally { client.release(); }
  });

  router.get('/organizations', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const query = typeof request.query.query === 'string' ? request.query.query.trim().slice(0, 100) : '';
    const page = Math.max(1, Number.parseInt(request.query.page || '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(request.query.pageSize || '10', 10) || 10));
    try {
      const result = await db.query(
        `SELECT o.id, o.name, o.slug, o."createdAt", o.lifecycle_status AS "lifecycleStatus", o.lifecycle_changed_at AS "lifecycleChangedAt", COUNT(*) OVER()::int AS "totalCount",
                u.id AS "administratorId", u.name AS "administratorName", u.email AS "administratorEmail"
                ,COALESCE(entitlements.security, 'suspended') AS "securityStatus"
                ,COALESCE(entitlements.attendance, 'suspended') AS "attendanceStatus", COALESCE(entitlements.assessments,'suspended') AS "assessmentsStatus", COALESCE(entitlements.obe,'suspended') AS "obeStatus", COALESCE(entitlements.timetable,'suspended') AS "timetableStatus"
           FROM organization o
           LEFT JOIN LATERAL (
             SELECT m."userId" FROM member m
              WHERE m."organizationId" = o.id AND m.role IN ('owner', 'org_admin')
              ORDER BY CASE WHEN m.role = 'org_admin' THEN 0 ELSE 1 END, m."createdAt" LIMIT 1
           ) administrator_member ON TRUE
           LEFT JOIN "user" u ON u.id = administrator_member."userId"
           LEFT JOIN LATERAL (
             SELECT MAX(status) FILTER (WHERE module_key = 'security') AS security,
                    MAX(status) FILTER (WHERE module_key = 'attendance_beta') AS attendance, MAX(status) FILTER (WHERE module_key='assessments') AS assessments, MAX(status) FILTER (WHERE module_key='obe') AS obe, MAX(status) FILTER (WHERE module_key='timetable') AS timetable
               FROM organization_entitlements WHERE organization_id = o.id AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW())
           ) entitlements ON TRUE
          WHERE o.lifecycle_status<>'pending' AND ($1 = ''
             OR POSITION(lower($1) IN lower(o.name)) > 0
             OR POSITION(lower($1) IN lower(COALESCE(u.name, ''))) > 0
             OR POSITION(lower($1) IN lower(COALESCE(u.email, ''))) > 0)
          ORDER BY o."createdAt" DESC
          LIMIT $2 OFFSET $3`,
        [query, pageSize, (page - 1) * pageSize],
      );
      return response.json({ organizations: result.rows, query, count: result.rowCount, total: result.rows[0]?.totalCount || 0 });
    } catch {
      return error(response, 503, 'Organizations could not be loaded.');
    }
  });

  router.put('/organizations/:organizationId/entitlements/:moduleKey', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const moduleKey = request.params.moduleKey;
    const nextStatus = request.body?.status;
    if (!MODULES.includes(moduleKey) || !['active', 'suspended'].includes(nextStatus)) {
      return error(response, 400, 'Invalid subscription module or status.');
    }
    let config;
    try { config = validateSubscriptionConfig(request.body); }
    catch (cause) { return error(response, 400, cause.message); }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const organization = await client.query(`SELECT id FROM organization WHERE id = $1 FOR UPDATE`, [request.params.organizationId]);
      if (organization.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Organization not found.');
      }
      const previous = await client.query(
        `SELECT status,tier,limits,starts_at,ends_at FROM organization_entitlements WHERE organization_id = $1 AND module_key = $2 FOR UPDATE`,
        [request.params.organizationId, moduleKey],
      );
      await client.query(
        `INSERT INTO organization_entitlements (organization_id, module_key, status, changed_by_user_id,tier,limits,starts_at,ends_at)
         VALUES ($1, $2, $3, $4,$5,$6::jsonb,$7,$8)
         ON CONFLICT (organization_id, module_key) DO UPDATE SET
           status = EXCLUDED.status, changed_by_user_id = EXCLUDED.changed_by_user_id,
           tier=EXCLUDED.tier,limits=EXCLUDED.limits,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,changed_at = NOW()`,
        [request.params.organizationId, moduleKey, nextStatus, request.actor.user.id,config.tier,JSON.stringify(config.limits),config.startsAt,config.endsAt],
      );
      await client.query(
        `INSERT INTO platform_subscription_audit
           (organization_id, actor_user_id, module_key, previous_status, new_status,previous_config,new_config)
         VALUES ($1, $2, $3, $4, $5,$6::jsonb,$7::jsonb)`,
        [request.params.organizationId, request.actor.user.id, moduleKey, previous.rows[0]?.status || null, nextStatus,JSON.stringify(previous.rows[0] || null),JSON.stringify(config)],
      );
      await client.query('COMMIT');
      return response.json({ organizationId: request.params.organizationId, module: moduleKey, status: nextStatus, ...config });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'Subscription module could not be updated safely.');
    } finally {
      client.release();
    }
  });

  router.get('/department-enrollments', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic directory access required.');
    const { membership, departmentIds } = scope;
    const query = typeof request.query.query === 'string' ? request.query.query.trim().slice(0, 100) : '';
    const departmentId = typeof request.query.departmentId === 'string' ? request.query.departmentId.trim() : '';
    const enrollmentYear = Math.max(0, Number.parseInt(request.query.enrollmentYear || '0', 10) || 0);
    const includeArchived = request.query.includeArchived === 'true';
    if (departmentIds && departmentId && !departmentIds.includes(departmentId)) return error(response, 403, 'That department is outside your assigned scope.');
    const personType = request.query.type === 'faculty' ? 'faculty' : 'student';
    const page = Math.max(1, Number.parseInt(request.query.page || '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(request.query.pageSize || '10', 10) || 10));
    try {
      const result = await db.query(
        `WITH assigned_departments AS (
           SELECT d.id, d.name, d.code
             FROM departments d
            WHERE d.organization_id = $2 AND d.archived_at IS NULL
              AND ($1::uuid[] IS NULL OR d.id = ANY($1::uuid[]))
              AND ($7::text = '' OR d.id::text = $7)
         ), directory AS (
           SELECT p.id, p.name, p.registration_number AS "registrationNumber",
                  p.person_type AS "personType", p.batch_number AS "batchNumber",
                  p.enrollment_year AS "enrollmentYear", p.expected_completion_year AS "expectedCompletionYear",
                  CASE WHEN p.enrollment_year IS NULL THEN NULL ELSE
                    CASE
                      WHEN (EXTRACT(YEAR FROM CURRENT_DATE)::int - p.enrollment_year) * 2
                           + CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 8 THEN 1 ELSE 0 END
                           + CASE WHEN p.intake_term = 'spring' THEN 1 ELSE 0 END BETWEEN 1 AND 8
                      THEN (EXTRACT(YEAR FROM CURRENT_DATE)::int - p.enrollment_year) * 2
                           + CASE WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 8 THEN 1 ELSE 0 END
                           + CASE WHEN p.intake_term = 'spring' THEN 1 ELSE 0 END
                      ELSE NULL
                    END
                  END AS "currentSemester",
                  p.enrollment_status AS "enrollmentStatus", p.custom_values AS "customValues", p.created_at AS "createdAt",
                  d.id AS "departmentId", d.name AS "departmentName", d.code AS "departmentCode",
                  enrolled_by.name AS "enrolledBy", p.intake_term AS "intakeTerm",
                  teacher.id AS "teacherId", teacher.specialization, login_user.email, p.archived_at AS "archivedAt",
                  active_biometric.id AS "biometricIdentityId", (active_biometric.id IS NOT NULL) AS "biometricEnrolled", TRUE AS "managedProfile"
             FROM people p
             JOIN assigned_departments d ON d.id = p.department_id
             LEFT JOIN "user" enrolled_by ON enrolled_by.id=p.enrolled_by_user_id
             LEFT JOIN teachers teacher ON teacher.person_id=p.id AND teacher.organization_id=p.organization_id
             LEFT JOIN "user" login_user ON login_user.id=COALESCE(p.user_id,teacher.user_id)
             LEFT JOIN LATERAL (SELECT identity.id FROM biometric_identity_records identity WHERE identity.person_id=p.id AND identity.organization_id=p.organization_id AND identity.archived_at IS NULL ORDER BY identity.enrolled_at DESC LIMIT 1) active_biometric ON TRUE
            WHERE p.organization_id = $2
              AND p.person_type = $4
              AND ($9::boolean OR p.archived_at IS NULL)
           UNION ALL
           SELECT b.id, b.display_name AS name, NULL AS "registrationNumber",
                  'student' AS "personType", NULL AS "batchNumber", NULL::smallint AS "enrollmentYear", NULL::smallint AS "expectedCompletionYear",
                  NULL::int AS "currentSemester", 'enrolled' AS "enrollmentStatus", '{}'::jsonb AS "customValues", b.enrolled_at AS "createdAt",
                  d.id AS "departmentId", d.name AS "departmentName", d.code AS "departmentCode",
                  u.name AS "enrolledBy", NULL::text AS "intakeTerm", NULL::uuid AS "teacherId", NULL::text AS specialization, NULL::text AS email, NULL::timestamptz AS "archivedAt", b.id AS "biometricIdentityId", TRUE AS "biometricEnrolled", FALSE AS "managedProfile"
             FROM biometric_identity_records b
             JOIN assigned_departments d ON d.id = b.department_id
             JOIN "user" u ON u.id = b.enrolled_by_user_id
            WHERE b.organization_id = $2 AND b.archived_at IS NULL AND b.person_id IS NULL AND $4 = 'student'
         ), filtered AS (
           SELECT * FROM directory
            WHERE ($8 = 0 OR "enrollmentYear" = $8)
              AND ($3 = '' OR POSITION(lower($3) IN lower(name)) > 0
                   OR POSITION(lower($3) IN lower(COALESCE("registrationNumber", ''))) > 0)
         )
         SELECT *, COUNT(*) OVER()::int AS "filteredCount",
                (SELECT COUNT(*)::int FROM directory) AS "totalEnrolled"
           FROM filtered ORDER BY "createdAt" DESC, name, "registrationNumber" LIMIT $5 OFFSET $6`,
        [departmentIds, membership.organizationId, query, personType, pageSize, (page - 1) * pageSize, departmentId, enrollmentYear, includeArchived],
      );
      let totalEnrolled = result.rows[0]?.totalEnrolled;
      if (totalEnrolled === undefined) {
        const total = await db.query(
          `SELECT COUNT(*)::int AS count FROM (
             SELECT p.id FROM people p JOIN departments d ON d.id=p.department_id
              WHERE p.organization_id = $2 AND p.person_type = $3 AND d.archived_at IS NULL
                AND ($1::uuid[] IS NULL OR p.department_id=ANY($1::uuid[])) AND ($4::text='' OR p.department_id::text=$4)
                AND ($5::int=0 OR p.enrollment_year=$5)
                AND ($6::boolean OR p.archived_at IS NULL)
             UNION ALL
             SELECT b.id FROM biometric_identity_records b JOIN departments d ON d.id=b.department_id
              WHERE b.organization_id = $2 AND b.archived_at IS NULL AND b.person_id IS NULL AND $3 = 'student'
                AND d.archived_at IS NULL AND ($1::uuid[] IS NULL OR b.department_id=ANY($1::uuid[])) AND ($4::text='' OR b.department_id::text=$4) AND $5::int=0
           ) enrolled`,
          [departmentIds, membership.organizationId, personType, departmentId, enrollmentYear, includeArchived],
        );
        totalEnrolled = total.rows[0].count;
      }
      return response.json({
        enrollments: result.rows.map(({ filteredCount, totalEnrolled: _total, ...row }) => row),
        totalEnrolled,
        filteredCount: result.rows[0]?.filteredCount || 0,
        query,
      });
    } catch {
      return error(response, 503, 'Department enrollments could not be loaded.');
    }
  });

  router.delete('/organizations/:organizationId', (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const denial = permanentOrganizationDeletionDenied();
    return error(response, denial.status, denial.message);
  });

  // FR-TENANT-OFFBOARD-001: recorded export of all university data (no face
  // embeddings, passwords, tokens or secrets). Streams one consistent snapshot.
  router.post('/organizations/:organizationId/export', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    let reason;
    try { reason = validateOffboardingReason(request.body); } catch (cause) { return error(response, cause.status || 400, cause.message); }
    const organizationId = request.params.organizationId;
    const organization = await db.query('SELECT name FROM organization WHERE id=$1', [organizationId]);
    if (organization.rowCount !== 1) return error(response, 404, 'Organization not found.');
    const client = await db.connect();
    let started = false;
    try {
      const counts = await exportOrganization(client, organizationId, (chunk) => {
        if (!started) {
          started = true;
          response.status(200);
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Content-Disposition', `attachment; filename="organization-${organizationId}-export.json"`);
          response.setHeader('Cache-Control', 'no-store');
        }
        if (!response.write(chunk)) return new Promise((resolve) => response.once('drain', resolve));
        return undefined;
      });
      await client.query(
        `INSERT INTO platform_organization_lifecycle_audit
           (organization_id, organization_name, actor_user_id, action, previous_status, new_status, reason, details)
         SELECT id, name, $2, 'EXPORT_ORGANIZATION', lifecycle_status, lifecycle_status, $3, $4::jsonb FROM organization WHERE id=$1`,
        [organizationId, request.actor.user.id, reason, JSON.stringify({ rowCounts: counts })],
      );
      return response.end();
    } catch (cause) {
      if (started) return response.destroy(); // an incomplete file must not look complete
      return error(response, cause instanceof OffboardingError ? cause.status : 503, cause instanceof OffboardingError ? cause.message : 'The organization data could not be exported.');
    } finally {
      client.release();
    }
  });

  // FR-TENANT-OFFBOARD-001: permanent deletion after suspension + 30 days + export.
  router.post('/organizations/:organizationId/purge', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    let reason;
    try { reason = validateOffboardingReason(request.body); } catch (cause) { return error(response, cause.status || 400, cause.message); }
    const organizationId = request.params.organizationId;
    const state = async (queryable, lock = '') => {
      const organization = (await queryable.query(
        `SELECT id, name, lifecycle_status AS "lifecycleStatus", lifecycle_changed_at AS "lifecycleChangedAt" FROM organization WHERE id=$1 ${lock}`,
        [organizationId],
      )).rows[0] || null;
      const latest = (await queryable.query(
        `SELECT MAX(occurred_at) AS at FROM platform_organization_lifecycle_audit WHERE organization_id=$1 AND action='EXPORT_ORGANIZATION'`,
        [organizationId],
      )).rows[0]?.at || null;
      return { organization, latestExportAt: latest };
    };
    try {
      const before = await state(db);
      const problem = purgeProblem({ ...before, confirmation: request.body?.confirmation });
      if (problem) return error(response, problem.status, problem.message);
      const memberUserIds = (await db.query('SELECT DISTINCT "userId" FROM member WHERE "organizationId"=$1', [organizationId])).rows.map((row) => row.userId);
      const faceVectorsDeleted = await deleteOrganizationVectors(organizationId);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const locked = await state(client, 'FOR UPDATE');
        const lockedProblem = purgeProblem({ ...locked, confirmation: request.body?.confirmation });
        if (lockedProblem) { await client.query('ROLLBACK'); return error(response, lockedProblem.status, lockedProblem.message); }
        const deleted = await deleteTenantRows(client, organizationId);
        const usersDeleted = await deleteOrphanedUsers(client, memberUserIds);
        const rowsDeleted = Object.values(deleted).reduce((sum, value) => sum + value, 0);
        await client.query(
          `INSERT INTO platform_organization_lifecycle_audit
             (organization_id, organization_name, actor_user_id, action, previous_status, new_status, reason, details)
           VALUES ($1,$2,$3,'PURGE_ORGANIZATION','suspended','deleted',$4,$5::jsonb)`,
          [organizationId, locked.organization.name, request.actor.user.id, reason, JSON.stringify({ rowsDeleted, usersDeleted, faceVectorsDeleted })],
        );
        await client.query('COMMIT');
        return response.json({ organization: { id: organizationId, name: locked.organization.name }, status: 'deleted', rowsDeleted, usersDeleted, faceVectorsDeleted });
      } catch (cause) {
        await client.query('ROLLBACK').catch(() => {});
        throw cause;
      } finally {
        client.release();
      }
    } catch (cause) {
      if (cause instanceof OffboardingError) return error(response, cause.status, cause.message);
      return error(response, 409, 'The organization could not be deleted safely. Nothing in the database was deleted.');
    }
  });

  router.post('/organizations/:organizationId/suspension', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const organization = await client.query(
        `SELECT id, name, lifecycle_status AS "lifecycleStatus"
           FROM organization WHERE id=$1 FOR UPDATE`,
        [request.params.organizationId],
      );
      if (organization.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Organization not found.');
      }
      let input;
      try {
        input = validateOrganizationSuspension(request.body, organization.rows[0].name);
      } catch (cause) {
        await client.query('ROLLBACK');
        return error(response, 400, cause.message);
      }
      const previousStatus = organization.rows[0].lifecycleStatus;
      if (previousStatus === 'suspended') {
        await client.query('ROLLBACK');
        return response.json({
          organization: { id: organization.rows[0].id, name: organization.rows[0].name },
          status: 'suspended',
          changed: false,
        });
      }
      await client.query(
        `UPDATE organization
            SET lifecycle_status='suspended', lifecycle_changed_at=NOW(), lifecycle_changed_by_user_id=$2
          WHERE id=$1`,
        [request.params.organizationId, request.actor.user.id],
      );
      await client.query(
        `UPDATE organization_entitlements
            SET status='suspended', changed_by_user_id=$2, changed_at=NOW()
          WHERE organization_id=$1 AND status='active'`,
        [request.params.organizationId, request.actor.user.id],
      );
      await client.query(
        `INSERT INTO platform_organization_lifecycle_audit
           (organization_id, organization_name, actor_user_id, action, previous_status, new_status, reason)
         VALUES ($1,$2,$3,'SUSPEND_ORGANIZATION',$4,'suspended',$5)`,
        [request.params.organizationId, organization.rows[0].name, request.actor.user.id, previousStatus, input.reason],
      );
      await client.query('COMMIT');
      return response.json({
        organization: { id: organization.rows[0].id, name: organization.rows[0].name },
        status: 'suspended',
        changed: true,
      });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The organization could not be suspended safely.');
    } finally {
      client.release();
    }
  });

  router.post('/organizations', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const validation = validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    const name = request.body.organizationName?.trim();
    const slug = request.body.organizationSlug?.trim().toLowerCase();
    if (!name || !SLUG.test(slug || '')) return error(response, 400, 'Organization name and a valid lowercase slug are required.');

    let createdUser;
    try {
      const result = await auth.api.createUser({ body: {
        name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(),
        password: request.body.password, role: 'user',
      } });
      createdUser = result.user;
      const organization = await auth.api.createOrganization({ body: { name, slug, userId: createdUser.id } });
      await db.query(`UPDATE member SET role = 'org_admin' WHERE "userId" = $1 AND "organizationId" = $2`, [createdUser.id, organization.id]);
      for (const moduleKey of MODULES) {
        await db.query(`INSERT INTO organization_entitlements(organization_id,module_key,status,changed_by_user_id) VALUES($1,$2,'active',$3) ON CONFLICT(organization_id,module_key) DO UPDATE SET status='active',changed_by_user_id=EXCLUDED.changed_by_user_id,changed_at=NOW()`, [organization.id,moduleKey,request.actor.user.id]);
      }
      await db.query(`INSERT INTO organization_settings(organization_id) VALUES($1) ON CONFLICT DO NOTHING`, [organization.id]);
      return response.status(201).json({
        organization: { id: organization.id, name: organization.name, slug: organization.slug },
        administrator: { id: createdUser.id, name: createdUser.name, email: createdUser.email, role: 'org_admin' },
      });
    } catch (cause) {
      if (createdUser?.id) await removeCreatedUser(createdUser.id);
      return error(response, 409, cause?.message || 'The organization administrator could not be provisioned.');
    }
  });

  router.post('/departments', async (request, response) => {
    const orgMemberships = request.actor.memberships.filter((membership) => ['owner', 'org_admin'].includes(membership.role));
    if (orgMemberships.length !== 1) return error(response, 403, 'Exactly one organization-admin membership is required.');
    const validation = validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    const departmentName = request.body.departmentName?.trim();
    const departmentCode = request.body.departmentCode?.trim().toUpperCase();
    if (!departmentName || !CODE.test(departmentCode || '')) return error(response, 400, 'Department name and a 2–16 character uppercase code are required.');

    const organizationId = orgMemberships[0].organizationId;
    const seatProblem = await subscriptionLimitProblem(db, organizationId, 'maxUsers');
    if (seatProblem) return error(response, 409, seatProblem);
    let createdUser;
    try {
      const result = await auth.api.createUser({ body: {
        name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(),
        password: request.body.password, role: 'user',
      } });
      createdUser = result.user;
      await auth.api.addMember({ body: { userId: createdUser.id, role: 'department_admin', organizationId } });

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const department = await client.query(
          `INSERT INTO departments (id, organization_id, code, name)
           VALUES ($1, $2, $3, $4) RETURNING id, code, name`,
          [randomUUID(), organizationId, departmentCode, departmentName],
        );
        const member = await client.query(
          `SELECT id FROM member WHERE "userId" = $1 AND "organizationId" = $2 AND role = 'department_admin'`,
          [createdUser.id, organizationId],
        );
        if (member.rowCount !== 1) throw new Error('Department administrator membership was not created.');
        await client.query(
          `INSERT INTO department_admin_assignments (department_id, member_id) VALUES ($1, $2)`,
          [department.rows[0].id, member.rows[0].id],
        );
        await client.query('COMMIT');
        return response.status(201).json({
          department: department.rows[0],
          administrator: { id: createdUser.id, name: createdUser.name, email: createdUser.email, role: 'department_admin' },
        });
      } catch (cause) {
        await client.query('ROLLBACK');
        throw cause;
      } finally {
        client.release();
      }
    } catch (cause) {
      if (createdUser?.id) await removeCreatedUser(createdUser.id);
      return error(response, 409, subscriptionLimitMessage(cause) || cause?.message || 'The department administrator could not be provisioned.');
    }
  });

  router.get('/organization/departments',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    try{const result=await db.query(`SELECT d.id,d.code,d.name,d.created_at AS "createdAt",d.archived_at AS "archivedAt",m.id AS "administratorMemberId",u.name AS "administratorName",u.email AS "administratorEmail",r.id AS "deletionRequestId",r.status AS "deletionStatus" FROM departments d LEFT JOIN department_admin_assignments a ON a.department_id=d.id LEFT JOIN member m ON m.id=a.member_id AND m.role='department_admin' LEFT JOIN "user" u ON u.id=m."userId" LEFT JOIN LATERAL (SELECT id,status FROM department_deletion_requests WHERE department_id=d.id AND status IN ('pending','approved','processing') ORDER BY requested_at DESC LIMIT 1) r ON true WHERE d.organization_id=$1 ORDER BY d.created_at DESC, d.name`,[membership.organizationId]);return response.json({departments:result.rows});}catch{return error(response,503,'Departments could not be loaded.');}
  });

  router.patch('/people/:personId', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic directory access required.');
    const name = request.body?.name?.trim();
    const registrationNumber = request.body?.registrationNumber?.trim();
    const departmentId = request.body?.departmentId?.trim();
    const email = request.body?.email?.trim().toLowerCase();
    const password = request.body?.password || '';
    const confirmPassword = request.body?.confirmPassword || '';
    if (!name || !registrationNumber || !departmentId) return error(response, 400, 'Name, registration/teacher ID, and department are required.');
    if (email && !EMAIL.test(email)) return error(response, 400, 'Enter a valid login email.');
    if ((password || confirmPassword) && (password.length < 12 || password !== confirmPassword)) return error(response, 400, 'New passwords must match and contain at least 12 characters.');
    if (scope.departmentIds && !scope.departmentIds.includes(departmentId)) return error(response, 403, 'That department is outside your assigned scope.');
    const passwordHash = password ? await (await auth.$context).password.hash(password) : null;
    let createdLoginUser = null;
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT p.*,t.id AS teacher_id,t.specialization,t.user_id AS teacher_user_id FROM people p LEFT JOIN teachers t ON t.person_id=p.id AND t.archived_at IS NULL WHERE p.id=$1 AND p.organization_id=$2 AND p.archived_at IS NULL FOR UPDATE OF p`, [request.params.personId, scope.membership.organizationId]);
      if (!current.rowCount || (scope.departmentIds && !scope.departmentIds.includes(String(current.rows[0].department_id)))) { await client.query('ROLLBACK'); return error(response, 404, 'Person not found in your directory scope.'); }
      const department = await client.query(`SELECT id FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`, [departmentId, scope.membership.organizationId]);
      if (!department.rowCount) { await client.query('ROLLBACK'); return error(response, 400, 'Select an active department in this organization.'); }
      const person = current.rows[0];
      let loginUserId = person.user_id || person.teacher_user_id || null;
      let linkedTeacherAccount = false;
      if (person.person_type === 'faculty' && person.teacher_id && !loginUserId && email) {
        const candidate = await client.query(`SELECT u.id FROM "user" u JOIN member m ON m."userId"=u.id AND m."organizationId"=$2 AND m.role='teacher' WHERE lower(u.email)=lower($1) AND NOT EXISTS (SELECT 1 FROM teachers linked WHERE linked.organization_id=$2 AND linked.user_id=u.id AND linked.id<>$3 AND linked.archived_at IS NULL)`, [email, scope.membership.organizationId, person.teacher_id]);
        if (candidate.rowCount > 1) { await client.query('ROLLBACK'); return error(response, 409, 'More than one unlinked teacher account matches that email. Resolve the duplicate accounts before linking this profile.'); }
        if (candidate.rowCount === 1) {
          loginUserId = candidate.rows[0].id;
        } else {
          if (!password) { await client.query('ROLLBACK'); return error(response, 400, 'Enter and confirm a password of at least 12 characters to create a login for this email.'); }
          const seatProblem = await subscriptionLimitProblem(client, scope.membership.organizationId, 'maxUsers');
          if (seatProblem) { await client.query('ROLLBACK'); return error(response, 409, seatProblem); }
          try {
            const result = await auth.api.createUser({ body: { name, email, password, role: 'user' } });
            createdLoginUser = result.user;
            await auth.api.addMember({ body: { userId: createdLoginUser.id, role: 'teacher', organizationId: scope.membership.organizationId } });
            loginUserId = createdLoginUser.id;
          } catch {
            const cause = new Error('Teacher login provisioning failed.');
            cause.code = 'TEACHER_LOGIN_PROVISION_FAILED';
            throw cause;
          }
        }
        // A restored/recreated faculty profile may inherit the login that is
        // still retained on an archived teacher row. Archived history remains
        // intact, but only the active teacher may own the login association.
        await client.query(`UPDATE teachers SET user_id=NULL WHERE organization_id=$1 AND user_id=$2 AND id<>$3 AND archived_at IS NOT NULL`, [scope.membership.organizationId, loginUserId, person.teacher_id]);
        await client.query(`UPDATE teachers SET user_id=$1 WHERE id=$2 AND user_id IS NULL`, [loginUserId, person.teacher_id]);
        linkedTeacherAccount = true;
      }
      let batchNumber = null; let enrollmentYear = null; let intakeTerm = null;
      if (person.person_type === 'student') {
        batchNumber = request.body?.batchNumber?.trim(); enrollmentYear = Number.parseInt(request.body?.enrollmentYear, 10); intakeTerm = request.body?.intakeTerm === 'spring' ? 'spring' : 'fall';
        if (!batchNumber || !Number.isInteger(enrollmentYear) || enrollmentYear < 2000 || enrollmentYear > 2100) { await client.query('ROLLBACK'); return error(response, 400, 'Student batch and a valid enrollment year are required.'); }
      } else if (!request.body?.specialization?.trim()) { await client.query('ROLLBACK'); return error(response, 400, 'Faculty specialization is required.'); }
      await client.query(`UPDATE people SET name=$1,registration_number=$2,department_id=$3,batch_number=CASE WHEN person_type='student' THEN $4 ELSE batch_number END,enrollment_year=CASE WHEN person_type='student' THEN $5 ELSE enrollment_year END,intake_term=CASE WHEN person_type='student' THEN $6 ELSE intake_term END,updated_at=NOW() WHERE id=$7`, [name, registrationNumber, departmentId, batchNumber, enrollmentYear, intakeTerm, request.params.personId]);
      await client.query(`UPDATE biometric_identity_records SET display_name=$1,department_id=$2 WHERE person_id=$3 AND organization_id=$4 AND archived_at IS NULL`, [name, departmentId, request.params.personId, scope.membership.organizationId]);
      if (person.person_type === 'faculty' && person.teacher_id) await client.query(`UPDATE teachers SET department_id=$1,specialization=$2 WHERE id=$3`, [departmentId, request.body.specialization.trim(), person.teacher_id]);
      if (loginUserId && email) await client.query(`UPDATE "user" SET name=$1,email=$2,"updatedAt"=NOW() WHERE id=$3`, [name,email,loginUserId]);
      if (loginUserId && passwordHash && !createdLoginUser) {
        const credential = await client.query(`UPDATE account SET password=$1,"updatedAt"=NOW() WHERE "userId"=$2 AND "providerId"='credential'`, [passwordHash,loginUserId]);
        if (credential.rowCount !== 1) throw new Error('Credential account not found.');
        await client.query(`DELETE FROM session WHERE "userId"=$1`, [loginUserId]);
      }
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'UPDATE_PERSON','person',$4,$5::jsonb,$6::jsonb,'Administrator corrected directory metadata.')`, [scope.membership.organizationId, departmentId, request.actor.user.id, request.params.personId, JSON.stringify({ name: person.name, registrationNumber: person.registration_number, departmentId: person.department_id }), JSON.stringify({ name, registrationNumber, departmentId, batchNumber, enrollmentYear, intakeTerm, email: email || undefined, passwordChanged: Boolean(passwordHash), linkedTeacherAccount })]);
      await client.query('COMMIT');
      return response.json({ updated: true, id: request.params.personId });
    } catch (cause) {
      await client.query('ROLLBACK');
      if (createdLoginUser?.id) await removeCreatedUser(createdLoginUser.id);
      if (cause?.code === 'TEACHER_LOGIN_PROVISION_FAILED') return error(response, 409, 'That email cannot be provisioned. It may already belong to another account; use a different email or link the existing unassigned teacher account.');
      if (cause?.code === '23505' && cause?.constraint === 'people_organization_id_registration_number_key') return error(response, 409, 'That registration or teacher ID is already in use.');
      if (cause?.code === '23505') return error(response, 409, 'That email or teacher account is already linked to another active profile.');
      console.error('person_update_failed', { code: cause?.code, constraint: cause?.constraint, routine: cause?.routine });
      return error(response, 409, 'The profile could not be updated safely.');
    } finally { client.release(); }
  });

  router.delete('/people/:personId', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic directory access required.');
    const reason = request.body?.reason?.trim();
    if (!reason || reason.length < 5) return error(response, 400, 'Provide a deletion reason of at least 5 characters.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT p.*,t.id AS teacher_id FROM people p LEFT JOIN teachers t ON t.person_id=p.id AND t.archived_at IS NULL WHERE p.id=$1 AND p.organization_id=$2 AND p.archived_at IS NULL FOR UPDATE OF p`, [request.params.personId, scope.membership.organizationId]);
      if (!current.rowCount || (scope.departmentIds && !scope.departmentIds.includes(String(current.rows[0].department_id)))) { await client.query('ROLLBACK'); return error(response, 404, 'Person not found in your directory scope.'); }
      const person = current.rows[0];
      const biometric = await client.query(`SELECT id FROM biometric_identity_records WHERE organization_id=$1 AND person_id=$2 AND archived_at IS NULL LIMIT 1`, [scope.membership.organizationId, request.params.personId]);
      if (biometric.rowCount) { await client.query('ROLLBACK'); return error(response, 409, 'Remove the active biometric enrollment through the audited biometric deletion workflow before deleting this profile.'); }
      if (person.teacher_id) {
        await client.query(`UPDATE teachers SET archived_at=NOW() WHERE id=$1`, [person.teacher_id]);
      } else {
        await client.query(`UPDATE course_enrollments SET dropped_at=GREATEST(NOW(),enrolled_at) WHERE student_id=$1 AND dropped_at IS NULL`, [request.params.personId]);
      }
      await client.query(`UPDATE people SET enrollment_status='not_enrolled',archived_at=NOW(),updated_at=NOW() WHERE id=$1`, [request.params.personId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES($1,$2,$3,'ARCHIVE_PERSON','person',$4,$5::jsonb,$6)`, [scope.membership.organizationId, person.department_id, request.actor.user.id, request.params.personId, JSON.stringify({ name: person.name, registrationNumber: person.registration_number, personType: person.person_type }), reason]);
      await client.query('COMMIT');
      return response.json({ archived: true, id: request.params.personId });
    } catch (cause) {
      await client.query('ROLLBACK');
      console.error('person_archive_failed', { code: cause?.code, constraint: cause?.constraint });
      return error(response, 409, 'The profile could not be deleted safely because it is still referenced by active records.');
    } finally { client.release(); }
  });

  router.patch('/people/:personId/restore', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic directory access required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const person = await client.query(`SELECT p.*,t.id AS teacher_id FROM people p LEFT JOIN teachers t ON t.person_id=p.id WHERE p.id=$1 AND p.organization_id=$2 AND p.archived_at IS NOT NULL FOR UPDATE OF p`, [request.params.personId,scope.membership.organizationId]);
      if (!person.rowCount || (scope.departmentIds && !scope.departmentIds.includes(String(person.rows[0].department_id)))) { await client.query('ROLLBACK'); return error(response,404,'Archived profile not found in your directory scope.'); }
      if (person.rows[0].teacher_id) await client.query(`UPDATE teachers SET archived_at=NULL WHERE id=$1`, [person.rows[0].teacher_id]);
      await client.query(`UPDATE people SET archived_at=NULL,updated_at=NOW() WHERE id=$1`, [request.params.personId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'RESTORE_PERSON','person',$4,$5::jsonb,$6::jsonb,'Administrator restored an archived directory profile.')`, [scope.membership.organizationId,person.rows[0].department_id,request.actor.user.id,request.params.personId,JSON.stringify({archived:true}),JSON.stringify({archived:false})]);
      await client.query('COMMIT');
      return response.json({ restored: true, id: request.params.personId });
    } catch (cause) {
      await client.query('ROLLBACK');
      return error(response,cause?.code==='23505'?409:503,cause?.code==='23505'?'This profile conflicts with an active registration.':'The archived profile could not be restored.');
    } finally { client.release(); }
  });

  router.delete('/organization/departments/:departmentId',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A deletion reason is required.');const client=await db.connect();try{await client.query('BEGIN');
      const department=await client.query(`SELECT id,name FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Department not found.');}
      await client.query(`UPDATE departments SET archived_at=NOW(),updated_at=NOW() WHERE id=$1`,[request.params.departmentId]);
      await client.query(`UPDATE cameras SET enabled=false,updated_at=NOW() WHERE department_id=$1 AND archived_at IS NULL`,[request.params.departmentId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'ARCHIVE_DEPARTMENT','department',$2,$4::jsonb,$5)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,JSON.stringify({name:department.rows[0].name}),reason]);await client.query('COMMIT');return response.json({archived:true,id:request.params.departmentId,name:department.rows[0].name});
    }catch{await client.query('ROLLBACK');return error(response,409,'Department could not be removed safely.');}finally{client.release();}
  });

  router.patch('/organization/departments/:departmentId/restore',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    const reason=request.body?.reason?.trim();if(!reason||reason.length<5)return error(response,400,'A restoration reason is required.');const client=await db.connect();try{await client.query('BEGIN');
      const department=await client.query(`UPDATE departments SET archived_at=NULL,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND archived_at IS NOT NULL RETURNING id,name`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Archived department not found.');}
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,reason) VALUES($1,$2,$3,'RESTORE_DEPARTMENT','department',$2,$4)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,reason]);await client.query('COMMIT');return response.json({restored:true,department:department.rows[0]});
    }catch{await client.query('ROLLBACK');return error(response,409,'Department could not be restored safely.');}finally{client.release();}
  });

  router.post('/organization/departments/:departmentId/deletion-request',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    const reason=request.body?.reason?.trim();if(!reason||reason.length<10||reason.length>500)return error(response,400,'A permanent-deletion reason between 10 and 500 characters is required.');const client=await db.connect();try{await client.query('BEGIN');
      const department=await client.query(`SELECT id,name,code FROM departments WHERE id=$1 AND organization_id=$2 FOR UPDATE`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Department not found.');}
      const approvers=await client.query(`SELECT DISTINCT m."userId" AS id FROM member m WHERE m."organizationId"=$1 AND m.role IN ('owner','org_admin')`,[membership.organizationId]);if(approvers.rowCount<2){await client.query('ROLLBACK');return error(response,409,'Permanent deletion requires at least two registered organization administrators. Archive the department instead.');}
      const id=randomUUID();await client.query(`INSERT INTO department_deletion_requests(id,organization_id,department_id,department_name,department_code,requested_by_user_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,membership.organizationId,request.params.departmentId,department.rows[0].name,department.rows[0].code,request.actor.user.id,reason]);
      for(const approver of approvers.rows)await client.query(`INSERT INTO department_deletion_approvals(request_id,approver_user_id,decision,decided_at) VALUES($1,$2,$3,$4)`,[id,approver.id,approver.id===request.actor.user.id?'approved':'pending',approver.id===request.actor.user.id?new Date():null]);
      await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) SELECT $1,"userId",'DEPARTMENT_DELETION_APPROVAL',$2,'department_deletion_request',$3 FROM member WHERE "organizationId"=$1 AND role IN ('owner','org_admin') AND "userId"<>$4`,[membership.organizationId,`Approval required before permanently deleting ${department.rows[0].name}.`,id,request.actor.user.id]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,reason) VALUES($1,$2,$3,'REQUEST_DEPARTMENT_DELETION','department_deletion_request',$4,$5)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,id,reason]);await client.query('COMMIT');return response.status(201).json({requestId:id,status:'pending',requiredApprovals:approvers.rowCount});
    }catch(cause){await client.query('ROLLBACK');if(cause?.code==='23505')return error(response,409,'A permanent-deletion request is already open for this department.');return error(response,409,'The permanent-deletion request could not be created.');}finally{client.release();}
  });

  router.get('/organization/department-deletion-requests',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    try{const result=await db.query(`SELECT r.id,r.department_id AS "departmentId",r.department_name AS "departmentName",r.department_code AS "departmentCode",r.reason,r.status,r.requested_at AS "requestedAt",COUNT(*)::int AS "requiredApprovals",COUNT(*) FILTER(WHERE a.decision='approved')::int AS "approvedCount",MAX(a.decision) FILTER(WHERE a.approver_user_id=$2) AS "myDecision" FROM department_deletion_requests r JOIN department_deletion_approvals a ON a.request_id=r.id WHERE r.organization_id=$1 GROUP BY r.id ORDER BY r.requested_at DESC`,[membership.organizationId,request.actor.user.id]);return response.json({requests:result.rows});}catch{return error(response,503,'Deletion requests could not be loaded.');}
  });

  router.post('/organization/department-deletion-requests/:requestId/review',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');const decision=request.body?.decision;if(!['approved','rejected'].includes(decision))return error(response,400,'Decision must be approved or rejected.');const client=await db.connect();try{await client.query('BEGIN');
      const review=await client.query(`UPDATE department_deletion_approvals a SET decision=$1,decided_at=NOW() FROM department_deletion_requests r WHERE a.request_id=r.id AND r.id=$2 AND r.organization_id=$3 AND r.status='pending' AND a.approver_user_id=$4 AND a.decision='pending' RETURNING a.request_id`,[decision,request.params.requestId,membership.organizationId,request.actor.user.id]);if(review.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'This request is not pending your review.');}
      const counts=(await client.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE decision='approved')::int approved,COUNT(*) FILTER(WHERE decision='rejected')::int rejected FROM department_deletion_approvals WHERE request_id=$1`,[request.params.requestId])).rows[0];const status=counts.rejected>0?'rejected':counts.approved===counts.total?'approved':'pending';if(status!=='pending')await client.query(`UPDATE department_deletion_requests SET status=$1,resolved_at=NOW() WHERE id=$2`,[status,request.params.requestId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES($1,$2,'REVIEW_DEPARTMENT_DELETION','department_deletion_request',$3,$4::jsonb,$5)`,[membership.organizationId,request.actor.user.id,request.params.requestId,JSON.stringify({decision,status}),request.body?.reason?.trim()||`Administrator ${decision} the request.`]);await client.query('COMMIT');return response.json({status,approvedCount:counts.approved,requiredApprovals:counts.total});
    }catch{await client.query('ROLLBACK');return error(response,409,'The deletion review could not be recorded.');}finally{client.release();}
  });

  router.delete('/organization/department-admins/:memberId',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A removal reason is required.');const client=await db.connect();try{await client.query('BEGIN');
      const target=await client.query(`SELECT m.id,m."userId",u.name,u.email,a.department_id FROM member m JOIN "user" u ON u.id=m."userId" JOIN department_admin_assignments a ON a.member_id=m.id JOIN departments d ON d.id=a.department_id WHERE m.id=$1 AND m."organizationId"=$2 AND m.role='department_admin' AND d.archived_at IS NULL FOR UPDATE`,[request.params.memberId,membership.organizationId]);if(target.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Department administrator not found.');}
      await client.query(`DELETE FROM department_admin_assignments WHERE member_id=$1`,[request.params.memberId]);await client.query(`DELETE FROM member WHERE id=$1`,[request.params.memberId]);await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'REMOVE_DEPARTMENT_ADMIN','department_admin',$4,$5::jsonb,$6)`,[membership.organizationId,target.rows[0].department_id,request.actor.user.id,request.params.memberId,JSON.stringify({name:target.rows[0].name,email:target.rows[0].email}),reason]);await client.query('COMMIT');return response.json({removed:true});
    }catch{await client.query('ROLLBACK');return error(response,409,'Department administrator could not be removed.');}finally{client.release();}
  });

  router.post('/organization/departments/:departmentId/administrator',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');const validation=validateAccount(request.body);if(validation)return error(response,400,validation);let createdUser;try{
      const department=await db.query(`SELECT id,name FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1)return error(response,404,'Department not found.');const seatProblem=await subscriptionLimitProblem(db,membership.organizationId,'maxUsers');if(seatProblem)return error(response,409,seatProblem);const result=await auth.api.createUser({body:{name:request.body.name.trim(),email:request.body.email.trim().toLowerCase(),password:request.body.password,role:'user'}});createdUser=result.user;await auth.api.addMember({body:{userId:createdUser.id,role:'department_admin',organizationId:membership.organizationId}});const client=await db.connect();try{await client.query('BEGIN');const next=await client.query(`SELECT id FROM member WHERE "userId"=$1 AND "organizationId"=$2 AND role='department_admin'`,[createdUser.id,membership.organizationId]);const old=await client.query(`SELECT member_id FROM department_admin_assignments WHERE department_id=$1`,[request.params.departmentId]);await client.query(`DELETE FROM department_admin_assignments WHERE department_id=$1`,[request.params.departmentId]);for(const row of old.rows)await client.query(`DELETE FROM member WHERE id=$1`,[row.member_id]);await client.query(`INSERT INTO department_admin_assignments (department_id,member_id) VALUES ($1,$2)`,[request.params.departmentId,next.rows[0].id]);await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES ($1,$2,$3,'REPLACE_DEPARTMENT_ADMIN','department_admin',$4,$5::jsonb,$6)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,next.rows[0].id,JSON.stringify({name:createdUser.name,email:createdUser.email}),request.body.reason?.trim()||'Administrator replacement']);await client.query('COMMIT');return response.status(201).json({administrator:{name:createdUser.name,email:createdUser.email}});}catch(cause){await client.query('ROLLBACK');throw cause;}finally{client.release();}
    }catch(cause){if(createdUser?.id)await removeCreatedUser(createdUser.id);return error(response,409,subscriptionLimitMessage(cause)||'Department administrator could not be replaced.');}
  });

  router.get('/academic/catalog', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    try {
      const result = await db.query(
        `SELECT
          (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC, x.name), '[]') FROM (SELECT id, code, name, created_at AS "createdAt" FROM departments WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR id=ANY($2)) AND archived_at IS NULL) x) departments,
          (SELECT COALESCE(json_agg(x ORDER BY x.name), '[]') FROM (SELECT id::text,code,name FROM departments WHERE organization_id=$1 AND archived_at IS NULL) x) "allDepartments",
          (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC, x.name), '[]') FROM (SELECT r.id, r.code, r.name, r.created_at AS "createdAt", r.department_id AS "departmentId", r.room_type AS "roomType", r.capacity,r.borrowable, c.id AS "cameraId", ($2::uuid[] IS NOT NULL AND r.department_id<>ALL($2)) AS shared, ARRAY(SELECT g.department_id::text FROM room_department_grants g WHERE g.room_id=r.id AND g.revoked_at IS NULL) AS "allowedDepartmentIds" FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.enabled AND c.archived_at IS NULL WHERE r.organization_id=$1 AND ($2::uuid[] IS NULL OR r.department_id=ANY($2) OR EXISTS(SELECT 1 FROM room_department_grants g WHERE g.room_id=r.id AND g.department_id=ANY($2) AND g.revoked_at IS NULL)) AND r.archived_at IS NULL) x) rooms,
          (SELECT COALESCE(json_agg(x ORDER BY x."startsOn" DESC, x."academicLevel" DESC), '[]') FROM (SELECT id, name, academic_level AS "academicLevel", semester_type AS "semesterType", is_active AS "isActive", active_days AS "activeDays",active_weekdays AS "activeWeekdays", department_id AS "departmentId", starts_on AS "startsOn", ends_on AS "endsOn" FROM academic_semesters WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR department_id=ANY($2)) AND archived_at IS NULL) x) semesters,
          (SELECT COALESCE(json_agg(x ORDER BY x."semesterId",x.code), '[]') FROM (
             SELECT section.id::text,section.code,section.department_id AS "departmentId",section.semester_id AS "semesterId",false AS implicit FROM academic_sections section JOIN academic_semesters s ON s.id=section.semester_id WHERE section.organization_id=$1 AND s.is_active AND ($2::uuid[] IS NULL OR section.department_id=ANY($2)) AND section.archived_at IS NULL
             UNION ALL
              SELECT 'default-'||s.id::text,'A',s.department_id,s.id,true FROM academic_semesters s WHERE s.organization_id=$1 AND s.is_active AND ($2::uuid[] IS NULL OR s.department_id=ANY($2)) AND s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM academic_sections section WHERE section.semester_id=s.id AND section.archived_at IS NULL)
           ) x) sections,
          (SELECT COALESCE(json_agg(x ORDER BY x."courseId",x."sectionCode"), '[]') FROM (
             SELECT assignment.course_id AS "courseId",assignment.department_id AS "departmentId",
                    assignment.section_id AS "sectionId",section.semester_id AS "semesterId",
                    section.code AS "sectionCode",assignment.teacher_id AS "teacherId"
               FROM course_section_assignments assignment
               JOIN teacher_course_qualifications qualification
                 ON qualification.teacher_id=assignment.teacher_id
                AND qualification.course_id=assignment.course_id
               JOIN academic_sections section ON section.id=assignment.section_id AND section.archived_at IS NULL
               JOIN academic_semesters semester ON semester.id=section.semester_id AND semester.archived_at IS NULL
              WHERE assignment.organization_id=$1
                AND semester.is_active AND ($2::uuid[] IS NULL OR assignment.department_id=ANY($2))
                AND assignment.archived_at IS NULL
          ) x) "courseSectionAssignments",
          (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC NULLS LAST,x."departmentName",x.code), '[]') FROM (
             SELECT c.id,c.id::text||':'||target.department_id::text AS "catalogKey",COALESCE(custom.code,c.code) code,COALESCE(custom.title,c.title) title,
                    COALESCE(custom.credit_hours,c.credit_hours) AS "creditHours",COALESCE(custom.delivery_type,c.delivery_type) AS "deliveryType",c.scheduling_mode AS "schedulingMode",COALESCE(custom.session_hours,c.session_hours) AS "sessionHours",COALESCE(custom.sessions_per_week,c.sessions_per_week) AS "sessionsPerWeek",
                    target.department_id AS "departmentId",target_department.name AS "departmentName",c.department_id AS "ownerDepartmentId",c.active_semester_id AS "activeSemesterId",
                    owner_department.name AS "ownerDepartmentName",(custom.course_id IS NOT NULL) AS "isCustomized",c.semester_id AS "semesterId",course_semester.academic_level AS "academicLevel",
                    (SELECT MAX(a.occurred_at) FROM tenant_audit_events a WHERE a.organization_id=c.organization_id AND a.target_type='course' AND a.target_id=c.id::text AND a.action='CREATE_ACADEMIC_RESOURCE') AS "createdAt"
             FROM courses c
             JOIN (SELECT id course_id,department_id FROM courses WHERE organization_id=$1 AND archived_at IS NULL
                   UNION SELECT course_id,department_id FROM course_offerings WHERE organization_id=$1 AND archived_at IS NULL
                   UNION SELECT course_id,department_id FROM department_course_customizations WHERE organization_id=$1) target ON target.course_id=c.id
             JOIN departments target_department ON target_department.id=target.department_id AND target_department.archived_at IS NULL
             JOIN departments owner_department ON owner_department.id=c.department_id
             LEFT JOIN academic_semesters course_semester ON course_semester.id=c.semester_id
             LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=target.department_id AND custom.organization_id=c.organization_id
             WHERE c.organization_id=$1 AND ($2::uuid[] IS NULL OR target.department_id=ANY($2)) AND c.archived_at IS NULL
          ) x) courses,
          (SELECT COALESCE(json_agg(x ORDER BY x."departmentName",x.code), '[]') FROM (
             SELECT c.id::text,c.code,c.title,c.credit_hours AS "creditHours",c.delivery_type AS "deliveryType",c.session_hours AS "sessionHours",c.sessions_per_week AS "sessionsPerWeek",
                    c.department_id::text AS "departmentId",d.code AS "departmentCode",d.name AS "departmentName",c.scheduling_mode AS "schedulingMode",
                    semester.academic_level AS "academicLevel",c.active_semester_id AS "activeSemesterId",
                    COALESCE((SELECT json_agg(json_build_object('id',section.id,'code',section.code,'semesterId',active.id) ORDER BY section.code)
                      FROM academic_semesters active JOIN academic_sections section ON section.semester_id=active.id AND section.archived_at IS NULL
                      WHERE active.organization_id=c.organization_id AND active.department_id=c.department_id AND active.academic_level=semester.academic_level AND active.is_active AND active.archived_at IS NULL),'[]') AS "availableSections"
               FROM courses c
               JOIN departments d ON d.id=c.department_id AND d.archived_at IS NULL
               LEFT JOIN academic_semesters semester ON semester.id=c.semester_id
              WHERE c.organization_id=$1 AND c.archived_at IS NULL
          ) x) "centralCourses",
          (SELECT COALESCE(json_agg(x ORDER BY x.code), '[]') FROM (SELECT co.id, co.semester_id AS "semesterId", co.department_id AS "departmentId", COALESCE(custom.code,c.code) code, COALESCE(custom.title,c.title) title FROM course_offerings co JOIN courses c ON c.id = co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id WHERE co.organization_id = $1 AND ($2::uuid[] IS NULL OR co.department_id = ANY($2)) AND co.archived_at IS NULL AND c.archived_at IS NULL) x) offerings,
          (SELECT COALESCE(json_agg(x ORDER BY x."createdAt" DESC, x.name), '[]') FROM (SELECT t.id, p.name, p.registration_number AS "registrationNumber", p.created_at AS "createdAt", p.id AS "personId", t.department_id AS "departmentId", d.code AS "departmentCode", d.name AS "departmentName", t.specialization,t.scheduling_type AS "schedulingType", t.preferred_start_time::text AS "preferredStart", t.preferred_end_time::text AS "preferredEnd", t.preference_priority AS "preferencePriority", u.email, ARRAY(SELECT tq.course_id::text FROM teacher_course_qualifications tq JOIN courses c ON c.id=tq.course_id WHERE tq.teacher_id=t.id AND c.archived_at IS NULL) AS "approvedCourseIds", ARRAY(SELECT tq.course_id::text FROM teacher_course_qualifications tq JOIN courses c ON c.id=tq.course_id WHERE tq.teacher_id=t.id AND c.archived_at IS NULL AND c.department_id=t.department_id) AS "primaryCourseIds", ARRAY(SELECT tq.course_id::text FROM teacher_course_qualifications tq JOIN courses c ON c.id=tq.course_id WHERE tq.teacher_id=t.id AND c.archived_at IS NULL AND c.department_id<>t.department_id) AS "secondaryCourseIds", ARRAY(SELECT DISTINCT assignment.course_id::text FROM teacher_course_assignments assignment JOIN academic_semesters active ON active.id=assignment.semester_id AND active.is_active AND active.archived_at IS NULL WHERE assignment.teacher_id=t.id AND assignment.organization_id=t.organization_id AND assignment.archived_at IS NULL) AS "activeCourseIds" FROM teachers t JOIN people p ON p.id=t.person_id JOIN departments d ON d.id=t.department_id LEFT JOIN "user" u ON u.id=t.user_id WHERE t.organization_id=$1 AND ($2::uuid[] IS NULL OR t.department_id=ANY($2) OR EXISTS(SELECT 1 FROM teacher_course_qualifications tq JOIN courses qc ON qc.id=tq.course_id WHERE tq.teacher_id=t.id AND qc.archived_at IS NULL AND qc.department_id=ANY($2))) AND t.archived_at IS NULL) x) teachers,
          (SELECT COALESCE(json_agg(x ORDER BY x."courseId",x.role), '[]') FROM (SELECT assignment.teacher_id AS "teacherId",assignment.course_id AS "courseId",assignment.semester_id AS "semesterId",assignment.role FROM teacher_course_assignments assignment JOIN academic_semesters semester ON semester.id=assignment.semester_id WHERE assignment.organization_id=$1 AND assignment.archived_at IS NULL AND semester.is_active AND ($2::uuid[] IS NULL OR semester.department_id=ANY($2))) x) "teacherCourseAssignments",
          COALESCE((SELECT json_build_object('dayStart',settings.day_start::text,'dayEnd',settings.day_end::text,'breakStart',settings.break_start::text,'breakDurationMinutes',settings.break_duration_minutes) FROM organization_settings settings WHERE settings.organization_id=$1),json_build_object('dayStart','08:00','dayEnd','17:00','breakStart','13:00','breakDurationMinutes',60)) AS "daySettings",
          (SELECT COALESCE(json_agg(x ORDER BY x."courseCode", x."dayOfWeek", x."startTime"), '[]') FROM (
             SELECT te.id, co.id AS "offeringId",co.course_id AS "courseId",co.teacher_id AS "teacherId", co.semester_id AS "semesterId", co.department_id AS "departmentId", COALESCE(custom.code,c.code) AS "courseCode", COALESCE(custom.title,c.title) AS "courseTitle", s.name AS semester,
                    p.name AS teacher, r.code AS "roomCode", r.name AS "roomName", section.code AS "sectionCode", te.day_of_week AS "dayOfWeek",
                    te.start_time::text AS "startTime", te.end_time::text AS "endTime", te.effective_from AS "effectiveFrom", te.effective_until AS "effectiveUntil"
             FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id JOIN courses c ON c.id=co.course_id
             LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id
             JOIN academic_semesters s ON s.id=co.semester_id JOIN teachers t ON t.id=co.teacher_id JOIN people p ON p.id=t.person_id
             JOIN rooms r ON r.id=te.room_id LEFT JOIN academic_sections section ON section.id=te.section_id WHERE te.organization_id=$1 AND s.is_active AND ($2::uuid[] IS NULL OR te.department_id=ANY($2)) AND te.archived_at IS NULL AND co.archived_at IS NULL
          ) x) timetable`,
        [membership.organizationId, departmentIds],
      );
      return response.json(result.rows[0]);
    } catch (cause) { return error(response, 503, 'Academic configuration could not be loaded.'); }
  });

  router.post('/academic/teachers', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const schedulingOnly = request.body?.schedulingOnly === true;
    const validation = schedulingOnly
      ? (!request.body?.name?.trim() ? 'Teacher name is required.'
        : !request.body?.registrationNumber?.trim() ? 'Teacher ID is required.'
          : !request.body?.specialization?.trim() ? 'Teacher specialization is required.' : null)
      : validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    const preference = teacherTimePreference(request.body);
    if (preference.error) return error(response, 400, preference.error);
    if (!schedulingOnly && request.body.password !== request.body.confirmPassword) return error(response, 400, 'Teacher passwords do not match.');
    let departmentId = request.body.departmentId;
    const linkedPersonId = request.body.personId || null;
    let createdUser;
    try {
      if (linkedPersonId) {
        const person = await db.query(`SELECT id,department_id FROM people WHERE id=$1 AND organization_id=$2 AND person_type='faculty' AND enrollment_status='enrolled' AND archived_at IS NULL`, [linkedPersonId, membership.organizationId]);
        if (person.rowCount !== 1) return error(response, 400, 'Select a biometrically enrolled teacher in your organization.');
        departmentId = String(person.rows[0].department_id);
      }
      const department = await db.query('SELECT id FROM departments WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR id=ANY($3)) AND archived_at IS NULL', [departmentId, membership.organizationId, departmentIds]);
      if (department.rowCount !== 1) return error(response, 400, 'Select a department in this organization.');
      if (!schedulingOnly) {
        const seatProblem = await subscriptionLimitProblem(db, membership.organizationId, 'maxUsers');
        if (seatProblem) return error(response, 409, seatProblem);
        const result = await auth.api.createUser({ body: { name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(), password: request.body.password, role: 'user' } });
        createdUser = result.user;
        await auth.api.addMember({ body: { userId: createdUser.id, role: 'teacher', organizationId: membership.organizationId } });
      }
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const personId = linkedPersonId || randomUUID(); const teacherId = randomUUID();
        if (linkedPersonId) await client.query(`UPDATE people SET name=$1,updated_at=NOW() WHERE id=$2`, [request.body.name.trim(), personId]);
        else await client.query(`INSERT INTO people (id, organization_id, department_id, person_type, registration_number, name) VALUES ($1,$2,$3,'faculty',$4,$5)`, [personId, membership.organizationId, departmentId, request.body.registrationNumber.trim(), request.body.name.trim()]);
        await client.query(`INSERT INTO teachers (id, organization_id, department_id, person_id, user_id, specialization,scheduling_type,preferred_start_time,preferred_end_time,preference_priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [teacherId, membership.organizationId, departmentId, personId, createdUser?.id || null, request.body.specialization?.trim() || (schedulingOnly ? 'Scheduling record - biometric enrollment pending' : null),request.body.schedulingType==='secondary-capable'?'secondary-capable':'primary',preference.start,preference.end,preference.priority]);
        const primaryCourseIds = Array.isArray(request.body.primaryCourseIds) ? [...new Set(request.body.primaryCourseIds)] : (Array.isArray(request.body.courseIds) ? [...new Set(request.body.courseIds)] : []);
        const secondaryCourseIds = Array.isArray(request.body.secondaryCourseIds) ? [...new Set(request.body.secondaryCourseIds)] : [];
        const courseIds = [...new Set([...primaryCourseIds, ...secondaryCourseIds])];
        const activeCourseIds = Array.isArray(request.body.activeCourseIds) ? [...new Set(request.body.activeCourseIds)] : [];
        if (primaryCourseIds.some((courseId) => secondaryCourseIds.includes(courseId))) throw new Error('A course cannot be both primary and secondary.');
        if (courseIds.length && !schedulingOnly && !request.body.semesterId) throw new Error('A semester is required when assigning courses.');
        for (const courseId of courseIds) {
          const course = schedulingOnly
            ? await client.query(`SELECT id,department_id FROM courses WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`, [courseId, membership.organizationId])
            : await client.query(`SELECT c.id,c.department_id FROM courses c JOIN academic_semesters s ON s.id=$2 AND s.department_id=c.department_id AND s.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$3 AND ($4::uuid[] IS NULL OR c.department_id=ANY($4)) AND c.archived_at IS NULL AND s.archived_at IS NULL`, [courseId, request.body.semesterId, membership.organizationId, departmentIds]);
          if (course.rowCount !== 1) throw new Error('A selected course or semester is outside your department.');
          const isPrimary = primaryCourseIds.includes(courseId);
          if ((isPrimary && String(course.rows[0].department_id) !== String(departmentId)) || (!isPrimary && String(course.rows[0].department_id) === String(departmentId))) throw new Error('Primary courses must belong to the faculty department; secondary courses must belong to another department.');
          await client.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [teacherId,courseId]);
          if (!schedulingOnly) await client.query(`INSERT INTO course_offerings (id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (course_id,semester_id,teacher_id) DO NOTHING`, [randomUUID(),membership.organizationId,course.rows[0].department_id,courseId,request.body.semesterId,teacherId]);
        }
        await syncActiveTeacherCourseAssignments(client, { organizationId: membership.organizationId, teacherId, primaryCourseIds, secondaryCourseIds, activeCourseIds });
        await syncTeacherSectionAssignments(client, { organizationId: membership.organizationId, teacherId, sectionAssignments: request.body?.sectionAssignments, selectedCourseIds: activeCourseIds });
        await client.query(`INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type, target_id, after_values) VALUES ($1,$2,$3,'CREATE_TEACHER','teacher',$4,$5::jsonb)`, [membership.organizationId, departmentId, request.actor.user.id, teacherId, JSON.stringify({ name: request.body.name.trim(), schedulingOnly, email: createdUser ? request.body.email.trim().toLowerCase() : null })]);
        await client.query('COMMIT');
        return response.status(201).json({ teacher: { id: teacherId, name: request.body.name.trim(), email: createdUser ? request.body.email.trim().toLowerCase() : null, schedulingOnly, departmentId, assignedCourses: courseIds.length, primaryCourses: primaryCourseIds.length, secondaryCourses: secondaryCourseIds.length } });
      } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
    } catch (cause) { if (createdUser?.id) await removeCreatedUser(createdUser.id); return error(response, 409, subscriptionLimitMessage(cause) || 'Teacher could not be provisioned.'); }
  });

  router.put('/academic/day-settings', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.timetableEnabled);
    if (!membership) return error(response, 403, 'Organization-admin timetable access required.');
    const dayStart = String(request.body?.dayStart || ''); const dayEnd = String(request.body?.dayEnd || '');
    const breakStart = String(request.body?.breakStart || ''); const breakDurationMinutes = Number(request.body?.breakDurationMinutes);
    if (!/^\d{2}:\d{2}$/.test(dayStart) || !/^\d{2}:\d{2}$/.test(dayEnd) || !/^\d{2}:\d{2}$/.test(breakStart)
      || !Number.isInteger(breakDurationMinutes) || breakDurationMinutes < 30 || breakDurationMinutes > 180 || breakDurationMinutes % 30) {
      return error(response, 400, 'Use valid half-hour day and break settings.');
    }
    try {
      const result = await db.query(`INSERT INTO organization_settings(organization_id,day_start,day_end,break_start,break_duration_minutes,updated_at) VALUES($1,$2::time,$3::time,$4::time,$5,NOW()) ON CONFLICT(organization_id) DO UPDATE SET day_start=EXCLUDED.day_start,day_end=EXCLUDED.day_end,break_start=EXCLUDED.break_start,break_duration_minutes=EXCLUDED.break_duration_minutes,updated_at=NOW() RETURNING day_start::text AS "dayStart",day_end::text AS "dayEnd",break_start::text AS "breakStart",break_duration_minutes AS "breakDurationMinutes"`, [membership.organizationId,dayStart,dayEnd,breakStart,breakDurationMinutes]);
      return response.json({ daySettings: result.rows[0] });
    } catch { return error(response, 400, 'The break must fit strictly inside the teaching day.'); }
  });

  router.post('/academic/students', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Student provisioning access required.');
    const validation = validateAccount(request.body);
    if (validation) return error(response, 400, validation.replaceAll('Administrator', 'Student').replace('administrator', 'student'));
    if (request.body.password !== request.body.confirmPassword) return error(response, 400, 'Student passwords do not match.');
    const personId = request.body.personId;
    let createdUser;
    try {
      const person = await db.query(`SELECT id,department_id,name,user_id FROM people WHERE id=$1 AND organization_id=$2 AND person_type='student' AND enrollment_status='enrolled' AND archived_at IS NULL`, [personId, scope.membership.organizationId]);
      if (person.rowCount !== 1) return error(response, 400, 'Select a biometrically enrolled student in your organization.');
      if (scope.departmentIds && !scope.departmentIds.includes(String(person.rows[0].department_id))) return error(response, 403, 'The student is outside your assigned department.');
      if (person.rows[0].user_id) return error(response, 409, 'This student already has a login account.');
      const seatProblem = await subscriptionLimitProblem(db, scope.membership.organizationId, 'maxUsers');
      if (seatProblem) return error(response, 409, seatProblem);
      const result = await auth.api.createUser({ body: { name: person.rows[0].name, email: request.body.email.trim().toLowerCase(), password: request.body.password, role: 'user' } });
      createdUser = result.user;
      await auth.api.addMember({ body: { userId: createdUser.id, role: 'student', organizationId: scope.membership.organizationId } });
      const linked = await db.query(`UPDATE people SET user_id=$1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND user_id IS NULL RETURNING id`, [createdUser.id,personId,scope.membership.organizationId]);
      if (linked.rowCount !== 1) throw new Error('Student account link conflict.');
      await db.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES($1,$2,$3,'PROVISION_STUDENT_LOGIN','student',$4,$5::jsonb)`, [scope.membership.organizationId,person.rows[0].department_id,request.actor.user.id,personId,JSON.stringify({ email: request.body.email.trim().toLowerCase() })]);
      return response.status(201).json({ student: { id: personId, email: request.body.email.trim().toLowerCase() } });
    } catch (cause) {
      if (createdUser?.id) await removeCreatedUser(createdUser.id);
      return error(response, 409, subscriptionLimitMessage(cause) || 'Student login could not be provisioned.');
    }
  });

  router.patch('/academic/teachers/:teacherId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const name = request.body?.name?.trim();
    if (!name) return error(response, 400, 'Teacher name is required.');
    const primaryCourseIds = Array.isArray(request.body?.primaryCourseIds) ? [...new Set(request.body.primaryCourseIds)] : (Array.isArray(request.body?.courseIds) ? [...new Set(request.body.courseIds)] : []);
    const secondaryCourseIds = Array.isArray(request.body?.secondaryCourseIds) ? [...new Set(request.body.secondaryCourseIds)] : [];
    const courseIds = [...new Set([...primaryCourseIds, ...secondaryCourseIds])];
    const preference = teacherTimePreference(request.body);
    if (preference.error) return error(response, 400, preference.error);
    const activeCourseIds = Array.isArray(request.body?.activeCourseIds) ? [...new Set(request.body.activeCourseIds)] : [];
    if (primaryCourseIds.some((courseId) => secondaryCourseIds.includes(courseId))) return error(response, 400, 'A course cannot be both primary and secondary.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const teacher = await client.query(`SELECT t.id,t.person_id,t.department_id,p.name,t.specialization FROM teachers t JOIN people p ON p.id=t.person_id WHERE t.id=$1 AND t.organization_id=$2 AND ($3::uuid[] IS NULL OR t.department_id=ANY($3)) AND t.archived_at IS NULL FOR UPDATE OF t,p`, [request.params.teacherId, scope.membership.organizationId, scope.departmentIds]);
      if (teacher.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Faculty member not found in your authorized scope.'); }
      if (courseIds.length) {
        const courses = await client.query(`SELECT id::text,department_id::text FROM courses WHERE id=ANY($1::uuid[]) AND organization_id=$2 AND archived_at IS NULL`, [courseIds, scope.membership.organizationId]);
        if (courses.rowCount !== courseIds.length) { await client.query('ROLLBACK'); return error(response, 400, 'Every selected course must belong to this organization.'); }
        const byId = new Map(courses.rows.map((course) => [course.id, course]));
        const homeDepartment = String(teacher.rows[0].department_id);
        if (primaryCourseIds.some((id) => byId.get(id)?.department_id !== homeDepartment) || secondaryCourseIds.some((id) => byId.get(id)?.department_id === homeDepartment)) { await client.query('ROLLBACK'); return error(response, 400, 'Primary courses must belong to the faculty department; secondary courses must belong to another department.'); }
      }
      await client.query(`UPDATE people SET name=$1,updated_at=NOW() WHERE id=$2`, [name, teacher.rows[0].person_id]);
      await client.query(`UPDATE teachers SET specialization=$1,scheduling_type=$2,preferred_start_time=$3,preferred_end_time=$4,preference_priority=$5 WHERE id=$6`, [request.body?.specialization?.trim() || null, request.body?.schedulingType==='secondary-capable'||secondaryCourseIds.length?'secondary-capable':'primary',preference.start,preference.end,preference.priority,request.params.teacherId]);
      await client.query(`DELETE FROM teacher_course_qualifications WHERE teacher_id=$1`, [request.params.teacherId]);
      for (const courseId of courseIds) await client.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2)`, [request.params.teacherId, courseId]);
      await syncActiveTeacherCourseAssignments(client, { organizationId: scope.membership.organizationId, teacherId: request.params.teacherId, primaryCourseIds, secondaryCourseIds, activeCourseIds });
      await syncTeacherSectionAssignments(client, { organizationId: scope.membership.organizationId, teacherId: request.params.teacherId, sectionAssignments: request.body?.sectionAssignments, selectedCourseIds: activeCourseIds });
      // A section assignment is an exact scheduling decision, but it must not
      // outlive the teacher's current approved-course list. Without this cleanup
      // an old row silently overrides what the department admin just saved.
      await client.query(`UPDATE course_section_assignments assignment
        SET archived_at=NOW()
        WHERE assignment.teacher_id=$1 AND assignment.department_id=$2
          AND assignment.archived_at IS NULL
          AND (NOT EXISTS (
            SELECT 1 FROM teacher_course_qualifications qualification
            WHERE qualification.teacher_id=assignment.teacher_id
              AND qualification.course_id=assignment.course_id
          ) OR NOT EXISTS (
            SELECT 1 FROM teacher_course_assignments active_assignment
            JOIN academic_semesters active_semester ON active_semester.id=active_assignment.semester_id
              AND active_semester.is_active AND active_semester.archived_at IS NULL
            WHERE active_assignment.teacher_id=assignment.teacher_id
              AND active_assignment.course_id=assignment.course_id
              AND active_assignment.archived_at IS NULL
          ))`, [request.params.teacherId, teacher.rows[0].department_id]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'UPDATE_TEACHER_SCHEDULING','teacher',$4,$5::jsonb,$6::jsonb)`, [scope.membership.organizationId, teacher.rows[0].department_id, request.actor.user.id, request.params.teacherId, JSON.stringify({ name: teacher.rows[0].name, specialization: teacher.rows[0].specialization }), JSON.stringify({ name, specialization: request.body?.specialization?.trim() || null, preferredStart: preference.start, preferredEnd: preference.end, preferencePriority: preference.priority, primaryCourseIds, secondaryCourseIds, activeCourseIds })]);
      await client.query('COMMIT');
      return response.json({ updated: true });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Faculty scheduling details could not be updated.'); } finally { client.release(); }
  });

  router.get('/academic/resource-sharing', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    try {
      const [departments, rooms, requests] = await Promise.all([
        db.query(`SELECT id::text,code,name FROM departments WHERE organization_id=$1 AND archived_at IS NULL ORDER BY name`, [scope.membership.organizationId]),
        db.query(`SELECT r.id::text,r.code,r.name,r.room_type AS "roomType",r.capacity,r.department_id::text AS "departmentId",d.code AS "departmentCode",d.name AS "departmentName"
          FROM rooms r JOIN departments d ON d.id=r.department_id AND d.archived_at IS NULL
          WHERE r.organization_id=$1 AND r.archived_at IS NULL ORDER BY d.name,r.room_type,r.code`, [scope.membership.organizationId]),
        db.query(`SELECT request.id::text,request.requesting_department_id::text AS "requestingDepartmentId",request.owning_department_id::text AS "owningDepartmentId",request.room_id::text AS "roomId",request.status,request.decision_reason AS "decisionReason",request.created_at AS "createdAt",request.decided_at AS "decidedAt",source.code AS "requestingDepartmentCode",source.name AS "requestingDepartmentName",owner.code AS "owningDepartmentCode",owner.name AS "owningDepartmentName",room.code AS "roomCode",room.name AS "roomName",room.room_type AS "roomType"
          FROM scheduling_resource_requests request
          JOIN departments source ON source.id=request.requesting_department_id
          JOIN departments owner ON owner.id=request.owning_department_id
          JOIN rooms room ON room.id=request.room_id
          WHERE request.organization_id=$1 AND ($2::uuid[] IS NULL OR request.requesting_department_id=ANY($2) OR request.owning_department_id=ANY($2))
          ORDER BY (request.status='pending') DESC,request.created_at DESC`, [scope.membership.organizationId, scope.departmentIds]),
      ]);
      return response.json({ departments: departments.rows, rooms: rooms.rows, requests: requests.rows, managedDepartmentIds: scope.departmentIds });
    } catch {
      return error(response, 503, 'Room and lab sharing requests could not be loaded.');
    }
  });

  router.post('/academic/resource-sharing/requests', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope || scope.membership.role !== 'department_admin' || !scope.departmentIds?.length) return error(response, 403, 'Only a department administrator can request another department resource.');
    const requestingDepartmentId = String(request.body?.requestingDepartmentId || '');
    const roomId = String(request.body?.roomId || '');
    if (!scope.departmentIds.includes(requestingDepartmentId) || !roomId) return error(response, 400, 'Select your department and a room or lab.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const room = await client.query(`SELECT r.id,r.department_id,r.code,r.name,r.room_type,d.code department_code FROM rooms r JOIN departments d ON d.id=r.department_id WHERE r.id=$1 AND r.organization_id=$2 AND r.archived_at IS NULL AND d.archived_at IS NULL FOR UPDATE OF r`, [roomId, scope.membership.organizationId]);
      if (room.rowCount !== 1 || String(room.rows[0].department_id) === requestingDepartmentId) { await client.query('ROLLBACK'); return error(response, 400, 'Select a room or lab owned by another department.'); }
      const existingGrant = await client.query(`SELECT 1 FROM room_department_grants WHERE room_id=$1 AND department_id=$2 AND revoked_at IS NULL`, [roomId, requestingDepartmentId]);
      if (existingGrant.rowCount) { await client.query('ROLLBACK'); return error(response, 409, 'This resource is already approved for your department.'); }
      const id = randomUUID();
      await client.query(`INSERT INTO scheduling_resource_requests(id,organization_id,requesting_department_id,owning_department_id,room_id,requested_by_user_id) VALUES($1,$2,$3,$4,$5,$6)`, [id, scope.membership.organizationId, requestingDepartmentId, room.rows[0].department_id, roomId, request.actor.user.id]);
      const message = `Resource request: ${room.rows[0].code} — ${room.rows[0].name} (${room.rows[0].room_type}) has been requested for timetable generation.`;
      await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) SELECT $1,m."userId",'SCHEDULING_RESOURCE_REQUEST',$2,'scheduling_resource_request',$3 FROM department_admin_assignments assignment JOIN member m ON m.id=assignment.member_id WHERE assignment.department_id=$4 AND m."organizationId"=$1`, [scope.membership.organizationId, message, id, room.rows[0].department_id]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES($1,$2,$3,'REQUEST_SCHEDULING_RESOURCE','scheduling_resource_request',$4,$5::jsonb)`, [scope.membership.organizationId, requestingDepartmentId, request.actor.user.id, id, JSON.stringify({ roomId, owningDepartmentId: room.rows[0].department_id, status: 'pending' })]);
      await client.query('COMMIT');
      return response.status(201).json({ request: { id, status: 'pending' } });
    } catch (cause) {
      await client.query('ROLLBACK');
      return error(response, cause.code === '23505' ? 409 : 503, cause.code === '23505' ? 'A pending request already exists for this resource.' : 'The resource request could not be submitted.');
    } finally { client.release(); }
  });

  router.post('/academic/resource-sharing/requests/:requestId/review', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope || scope.membership.role !== 'department_admin' || !scope.departmentIds?.length) return error(response, 403, 'Only the owning department administrator can review this request.');
    const decision = request.body?.decision;
    const reason = request.body?.reason?.trim() || null;
    if (!['approved', 'rejected'].includes(decision)) return error(response, 400, 'Decision must be approved or rejected.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const item = await client.query(`SELECT request.*,room.code,room.name,room.room_type FROM scheduling_resource_requests request JOIN rooms room ON room.id=request.room_id WHERE request.id=$1 AND request.organization_id=$2 AND request.owning_department_id=ANY($3::uuid[]) FOR UPDATE`, [request.params.requestId, scope.membership.organizationId, scope.departmentIds]);
      if (item.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Pending request not found for your department.'); }
      if (item.rows[0].status !== 'pending') { await client.query('ROLLBACK'); return error(response, 409, 'This request has already been reviewed.'); }
      await client.query(`UPDATE scheduling_resource_requests SET status=$1,decision_reason=$2,decided_by_user_id=$3,decided_at=NOW() WHERE id=$4`, [decision, reason, request.actor.user.id, request.params.requestId]);
      if (decision === 'approved') await client.query(`INSERT INTO room_department_grants(room_id,department_id,granted_by_user_id,revoked_at) VALUES($1,$2,$3,NULL) ON CONFLICT(room_id,department_id) DO UPDATE SET granted_by_user_id=EXCLUDED.granted_by_user_id,created_at=NOW(),revoked_at=NULL`, [item.rows[0].room_id, item.rows[0].requesting_department_id, request.actor.user.id]);
      const message = `${item.rows[0].code} — ${item.rows[0].name} resource request was ${decision}.`;
      await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) SELECT $1,m."userId",'SCHEDULING_RESOURCE_REVIEW',$2,'scheduling_resource_request',$3 FROM department_admin_assignments assignment JOIN member m ON m.id=assignment.member_id WHERE assignment.department_id=$4 AND m."organizationId"=$1`, [scope.membership.organizationId, message, request.params.requestId, item.rows[0].requesting_department_id]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'REVIEW_SCHEDULING_RESOURCE','scheduling_resource_request',$4,$5::jsonb,$6::jsonb,$7)`, [scope.membership.organizationId, item.rows[0].owning_department_id, request.actor.user.id, request.params.requestId, JSON.stringify({ status: 'pending' }), JSON.stringify({ status: decision, roomId: item.rows[0].room_id }), reason]);
      await client.query('COMMIT');
      return response.json({ reviewed: true, status: decision, grantActive: decision === 'approved' });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 503, 'The resource request could not be reviewed.');
    } finally { client.release(); }
  });

  router.post('/academic/resources', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const kind = request.body?.kind; const id = randomUUID(); const org = membership.organizationId;
    try {
      let created;
      if (kind === 'room') created = await db.query(`INSERT INTO rooms (id,organization_id,department_id,code,name,room_type,capacity,borrowable) SELECT $1,$2,d.id,$3,$4,$5,$6,$7 FROM departments d WHERE d.id=$8 AND d.organization_id=$2 AND ($9::uuid[] IS NULL OR d.id=ANY($9)) AND d.archived_at IS NULL RETURNING id`, [id,org,request.body.code?.trim().toUpperCase(),request.body.name?.trim(),request.body.roomType==='lab'?'lab':'lecture',Number(request.body.capacity)||null,request.body.borrowable===true,request.body.departmentId,departmentIds]);
      else if (kind === 'semester') {
        const organizationAdmin = request.actor.memberships.find((item) => canScheduleSemester(item, org));
        if (!organizationAdmin) return error(response, 403, 'Only an organization administrator can schedule a new semester.');
        const academicLevel = Number(request.body.academicLevel); const semesterType = semesterTypeForLevel(academicLevel);
        const selectedDepartments = [...new Set(Array.isArray(request.body.departmentIds) ? request.body.departmentIds : [])];
        if (!semesterType) return error(response, 400, 'Semester number must be between 1 and 8.');
        if (!selectedDepartments.length) return error(response, 400, 'Select at least one department.');
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const allowed = await client.query(`SELECT id::text FROM departments WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`, [org, selectedDepartments]);
          if (allowed.rowCount !== selectedDepartments.length) { await client.query('ROLLBACK'); return error(response, 400, 'One or more selected departments are invalid.'); }
          const semesterIds = [];
          for (const departmentId of selectedDepartments) {
            const semesterId = randomUUID();
            await client.query(`INSERT INTO academic_semesters (id,organization_id,department_id,name,academic_level,semester_type,starts_on,ends_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [semesterId,org,departmentId,request.body.name?.trim(),academicLevel,semesterType,request.body.startsOn,request.body.endsOn]);
            await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'CREATE_ACADEMIC_RESOURCE','semester',$4,$5::jsonb)`, [org,departmentId,request.actor.user.id,semesterId,JSON.stringify({ ...request.body, departmentId })]);
            semesterIds.push(semesterId);
          }
          await client.query('COMMIT');
          return response.status(201).json({ ids: semesterIds, kind, departmentsScheduled: semesterIds.length });
        } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
      }
      else if (kind === 'course') {
        const { value, error: courseError } = validateCourseCustomization(request.body);
        if (courseError) return error(response, 400, courseError);
        const {code,title,creditHours:credits,deliveryType,schedulingMode,sessionHours,sessionsPerWeek} = value;
        const courseProblem = await subscriptionLimitProblem(db, org, 'maxCourses');
        if (courseProblem) return error(response, 409, courseProblem);
        created = await db.query(`INSERT INTO courses (id,organization_id,department_id,code,title,credit_hours,delivery_type,scheduling_mode,session_hours,sessions_per_week) SELECT $1,$2,d.id,$3,$4,$5,$6,$7,$8,$9 FROM departments d WHERE d.id=$10 AND d.organization_id=$2 AND ($11::uuid[] IS NULL OR d.id=ANY($11)) AND d.archived_at IS NULL RETURNING id`, [id,org,code,title,credits,deliveryType,schedulingMode,sessionHours,sessionsPerWeek,request.body.departmentId,departmentIds]);
      }
      else if (kind === 'timetable') {
        const offeringId = randomUUID();
        const client = await db.connect();
        try { await client.query('BEGIN');
          const scope = await client.query(`SELECT s.department_id FROM courses c JOIN academic_semesters s ON s.id=$2 AND s.organization_id=c.organization_id AND s.is_active JOIN teachers t ON t.id=$3 AND t.organization_id=c.organization_id JOIN rooms r ON r.id=$4 AND r.organization_id=c.organization_id AND r.archived_at IS NULL AND ${eligibleTimetableRoomSql} WHERE c.id=$1 AND c.organization_id=$5 AND c.archived_at IS NULL AND (c.department_id=s.department_id OR EXISTS(SELECT 1 FROM course_offerings linked WHERE linked.course_id=c.id AND linked.department_id=s.department_id) OR EXISTS(SELECT 1 FROM department_course_customizations custom WHERE custom.course_id=c.id AND custom.department_id=s.department_id))`, [request.body.courseId,request.body.semesterId,request.body.teacherId,request.body.roomId,org]);
          if (scope.rowCount !== 1 || (departmentIds && !departmentIds.includes(String(scope.rows[0].department_id)))) throw new Error('Invalid timetable relationship.');
          const requestedSectionId = String(request.body.sectionId || '');
          const section = requestedSectionId.startsWith('default-') || !requestedSectionId
            ? await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A') ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL RETURNING id`, [randomUUID(),org,scope.rows[0].department_id,request.body.semesterId])
            : await client.query(`SELECT id FROM academic_sections WHERE id=$1 AND semester_id=$2 AND department_id=$3 AND organization_id=$4 AND archived_at IS NULL`, [requestedSectionId,request.body.semesterId,scope.rows[0].department_id,org]);
          if (section.rowCount !== 1) throw new Error('Section does not belong to the selected semester.');
          scope.rows[0].section_id = section.rows[0].id;
          const conflict = await client.query(`SELECT 1 FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id
            WHERE te.organization_id=$1 AND te.day_of_week=$2 AND te.archived_at IS NULL
              AND te.start_time < $4::time AND te.end_time > $3::time
              AND (te.room_id=$5 OR co.teacher_id=$6 OR te.section_id=$7) LIMIT 1`, [org,request.body.dayOfWeek,request.body.startTime,request.body.endTime,request.body.roomId,request.body.teacherId,scope.rows[0].section_id]);
          if (conflict.rowCount) throw new Error('Teacher or room already has an overlapping class.');
          const existing = await client.query(`SELECT id FROM course_offerings WHERE organization_id=$1 AND course_id=$2 AND semester_id=$3 AND teacher_id=$4 AND archived_at IS NULL`, [org,request.body.courseId,request.body.semesterId,request.body.teacherId]);
          const selectedOffering = existing.rows[0]?.id || offeringId;
          if (!existing.rowCount) await client.query(`INSERT INTO course_offerings (id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES ($1,$2,$3,$4,$5,$6)`, [selectedOffering,org,scope.rows[0].department_id,request.body.courseId,request.body.semesterId,request.body.teacherId]);
          created = await client.query(`INSERT INTO timetable_entries (id,organization_id,department_id,offering_id,section_id,room_id,day_of_week,start_time,end_time,effective_from,effective_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [id,org,scope.rows[0].department_id,selectedOffering,scope.rows[0].section_id,request.body.roomId,request.body.dayOfWeek,request.body.startTime,request.body.endTime,request.body.effectiveFrom,request.body.effectiveUntil||null]);
          await client.query('COMMIT');
        } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
      } else return error(response, 400, 'Unsupported academic resource.');
      if (!created?.rowCount) return error(response, 400, 'Invalid or incomplete academic configuration.');
      await db.query(`INSERT INTO tenant_audit_events (organization_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,'CREATE_ACADEMIC_RESOURCE',$3,$4,$5::jsonb)`, [org,request.actor.user.id,kind,id,JSON.stringify(request.body)]);
      return response.status(201).json({ id, kind });
    } catch (cause) { return error(response, 409, subscriptionLimitMessage(cause) || 'Academic resource conflicts with existing data or is invalid.'); }
  });

  router.post('/academic/timetable/apply', async (request, response) => {
    const actorScope = await academicSchedulingActor(request);
    if (!actorScope) return error(response, 403, 'Academic-scheduling access required.');
    const sessions = Array.isArray(request.body?.sessions) ? request.body.sessions : [];
    if (!sessions.length || sessions.length > 20000) return error(response, 400, 'Apply one to 20,000 generated timetable sessions.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const applied = await applyTimetableSessions(client, actorScope, request.actor.user.id, sessions, { source: 'generated' });
      await client.query('COMMIT');
      return response.status(201).json({ applied: true, ...applied });
    } catch (cause) {
      await client.query('ROLLBACK');
      return applyFailure(response, cause);
    } finally { client.release(); }
  });

  // FR-TIMETABLE-VERSION-001: applied timetable history. A department
  // administrator sees only versions wholly inside their departments.
  router.get('/academic/timetable/versions', async (request, response) => {
    const actorScope = await academicSchedulingActor(request);
    if (!actorScope) return error(response, 403, 'Academic-scheduling access required.');
    const scoped = Boolean(actorScope.departmentIds);
    const result = await db.query(`SELECT v.id::text,v.department_ids::text[] AS "departmentIds",v.source,v.restored_from::text AS "restoredFrom",
        v.created_at AS "createdAt",v.entry_count AS "entryCount",u.name AS "createdBy",
        (SELECT COUNT(*)::int FROM timetable_entries te WHERE te.version_id=v.id AND te.archived_at IS NULL) AS "liveEntries"
      FROM timetable_versions v LEFT JOIN "user" u ON u.id=v.created_by
      WHERE v.organization_id=$1 AND ($2::boolean IS FALSE OR v.department_ids <@ $3::uuid[])
      ORDER BY v.created_at DESC LIMIT $4`,
    [actorScope.membership.organizationId, scoped, actorScope.departmentIds || [], TIMETABLE_VERSIONS_KEPT]);
    // Live classes in scope, including ones applied before version history existed.
    const live = await db.query(`SELECT COUNT(*)::int AS n FROM timetable_entries WHERE organization_id=$1 AND archived_at IS NULL
        AND ($2::boolean IS FALSE OR department_id=ANY($3::uuid[]))`, [actorScope.membership.organizationId, scoped, actorScope.departmentIds || []]);
    return response.json({ versions: result.rows, kept: TIMETABLE_VERSIONS_KEPT, liveEntries: live.rows[0].n });
  });

  router.post('/academic/timetable/versions/:versionId/restore', async (request, response) => {
    const actorScope = await academicSchedulingActor(request);
    if (!actorScope) return error(response, 403, 'Academic-scheduling access required.');
    if (!UUID_PATTERN.test(String(request.params.versionId))) return error(response, 404, 'Timetable version not found.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const version = await client.query(`SELECT id::text,department_ids::text[] AS department_ids,sessions FROM timetable_versions WHERE id=$1 AND organization_id=$2`,
        [request.params.versionId, actorScope.membership.organizationId]);
      const row = version.rows[0];
      // Same response for unknown and out-of-scope versions (no disclosure).
      if (!row || (actorScope.departmentIds && row.department_ids.some((id) => !actorScope.departmentIds.includes(id)))) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Timetable version not found.');
      }
      const restored = await applyTimetableSessions(client, actorScope, request.actor.user.id, row.sessions, { source: 'restored', restoredFrom: row.id });
      await client.query('COMMIT');
      return response.status(201).json({ restored: true, restoredFrom: row.id, ...restored });
    } catch (cause) {
      await client.query('ROLLBACK');
      return applyFailure(response, cause, { restoring: true });
    } finally { client.release(); }
  });

  router.patch('/academic/semesters/:semesterId/active', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    if (typeof request.body?.active !== 'boolean') return error(response, 400, 'Active state must be true or false.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`semester-activation:${membership.organizationId}`]);
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,is_active,starts_on,ends_on FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      const selectedDepartments = request.body.active ? [...new Set(Array.isArray(request.body.departmentIds) ? request.body.departmentIds : [])] : [String(semester.rows[0].department_id)];
      if (request.body.active && !selectedDepartments.length) { await client.query('ROLLBACK'); return error(response, 400, 'Select at least one department to activate this semester.'); }
      const allowed = await client.query(`SELECT id::text FROM departments WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`, [membership.organizationId, selectedDepartments]);
      if (allowed.rowCount !== selectedDepartments.length) { await client.query('ROLLBACK'); return error(response, 400, 'One or more selected departments are invalid.'); }
      const active = await client.query(`SELECT COUNT(*)::int AS count FROM academic_semesters WHERE organization_id=$1 AND is_active AND archived_at IS NULL`, [membership.organizationId]);
      const targetStates = request.body.active ? await client.query(`SELECT department_id::text,is_active FROM academic_semesters WHERE organization_id=$1 AND department_id=ANY($2::uuid[]) AND academic_level=$3 AND archived_at IS NULL`, [membership.organizationId, selectedDepartments, semester.rows[0].academic_level]) : { rows: [semester.rows[0]] };
      const additions = request.body.active ? selectedDepartments.length - targetStates.rows.filter((item) => item.is_active).length : 0;
      if (request.body.active && active.rows[0].count + additions > MAX_ACTIVE_SEMESTERS) {
        await client.query('ROLLBACK');
        return error(response, 409, `At most ${MAX_ACTIVE_SEMESTERS} semesters can be active for timetable generation. Deactivate another semester first.`);
      }
      const expectedType = semesterTypeForLevel(semester.rows[0].academic_level);
      if (!expectedType) { await client.query('ROLLBACK'); return error(response, 409, 'Set a semester number from 1 to 8 before activating this semester.'); }
      const updatedIds = [];
      for (const departmentId of selectedDepartments) {
        let target = await client.query(`SELECT id,is_active,archived_at FROM academic_semesters WHERE organization_id=$1 AND department_id=$2 AND academic_level=$3 ORDER BY (archived_at IS NULL) DESC,archived_at DESC NULLS FIRST,id LIMIT 1 FOR UPDATE`, [membership.organizationId, departmentId, semester.rows[0].academic_level]);
        if (!target.rowCount) target = await client.query(`INSERT INTO academic_semesters(id,organization_id,department_id,name,academic_level,semester_type,starts_on,ends_on,is_active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,is_active,archived_at`, [randomUUID(),membership.organizationId,departmentId,semester.rows[0].name,semester.rows[0].academic_level,expectedType,semester.rows[0].starts_on,semester.rows[0].ends_on,request.body.active]);
        else await client.query(`UPDATE academic_semesters SET archived_at=NULL,is_active=$1,semester_type=$2,name=$3,starts_on=$4,ends_on=$5 WHERE id=$6`, [request.body.active,expectedType,semester.rows[0].name,semester.rows[0].starts_on,semester.rows[0].ends_on,target.rows[0].id]);
        await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'SET_SEMESTER_ACTIVE','academic_semester',$4,$5::jsonb,$6::jsonb)`, [membership.organizationId,departmentId,request.actor.user.id,target.rows[0].id,JSON.stringify({ active: target.rows[0].is_active, archived: !!target.rows[0].archived_at }),JSON.stringify({ active: request.body.active, semesterType: expectedType, activatedFrom: request.params.semesterId })]);
        updatedIds.push(target.rows[0].id);
      }
      await client.query('COMMIT');
      return response.json({ updated: true, active: request.body.active, semesterType: expectedType, departmentsUpdated: updatedIds.length, ids: updatedIds });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester active state could not be changed.'); } finally { client.release(); }
  });

  router.patch('/academic/semesters/:semesterId/active-days', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Academic-scheduling access required.');
    const requestedWeekdays = Array.isArray(request.body?.activeWeekdays) ? [...new Set(request.body.activeWeekdays.map(Number))].sort() : null;
    const activeDays = requestedWeekdays?.length ?? Number(request.body?.activeDays);
    if (!Number.isInteger(activeDays) || activeDays < 1 || activeDays > 7) return error(response, 400, 'Choose one to seven active teaching days.');
    const activeWeekdays = requestedWeekdays || Array.from({ length: activeDays }, (_, index) => index + 1);
    if ((requestedWeekdays && requestedWeekdays.length !== request.body.activeWeekdays.length) || activeWeekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) return error(response, 400, 'Choose one to seven unique days from Monday through Sunday.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(
        `SELECT id,department_id,active_days,active_weekdays FROM academic_semesters
          WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3))
            AND is_active AND archived_at IS NULL FOR UPDATE`,
        [request.params.semesterId, scope.membership.organizationId, scope.departmentIds],
      );
      if (semester.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Active semester not found in your assigned department.');
      }
      await client.query('UPDATE academic_semesters SET active_days=$1,active_weekdays=$2::smallint[] WHERE id=$3', [activeDays,activeWeekdays,request.params.semesterId]);
      await client.query(
        `INSERT INTO tenant_audit_events
          (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values)
         VALUES ($1,$2,$3,'SET_SEMESTER_ACTIVE_DAYS','academic_semester',$4,$5::jsonb,$6::jsonb)`,
        [scope.membership.organizationId, semester.rows[0].department_id, request.actor.user.id,
          request.params.semesterId, JSON.stringify({ activeDays: semester.rows[0].active_days,activeWeekdays:semester.rows[0].active_weekdays }), JSON.stringify({ activeDays,activeWeekdays })],
      );
      await client.query('COMMIT');
      return response.json({ updated: true, semesterId: request.params.semesterId, activeDays,activeWeekdays });
    } catch (cause) {
      await client.query('ROLLBACK');
      if (cause.code === '23514') return error(response, 400, 'Active days must be between 1 and 5.');
      return error(response, 409, 'Semester active days could not be updated.');
    } finally {
      client.release();
    }
  });

  router.patch('/academic/semesters/:semesterId', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    const name = request.body?.name?.trim();
    const academicLevel = Number(request.body?.academicLevel);
    const semesterType = semesterTypeForLevel(academicLevel);
    const startsOn = request.body?.startsOn;
    const endsOn = request.body?.endsOn;
    if (!name || !semesterType || !startsOn || !endsOn) return error(response, 400, 'Name, semester number, start date, and end date are required.');
    if (endsOn < startsOn) return error(response, 400, 'Semester end date cannot be before its start date.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,starts_on,ends_on FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      const conflict = await client.query(`SELECT name,academic_level FROM academic_semesters WHERE organization_id=$1 AND department_id=$2 AND id<>$3 AND archived_at IS NULL AND (name=$4 OR academic_level=$5) LIMIT 1`, [membership.organizationId, semester.rows[0].department_id, request.params.semesterId, name, academicLevel]);
      if (conflict.rowCount) { await client.query('ROLLBACK'); return error(response, 409, conflict.rows[0].academic_level === academicLevel ? `Semester ${academicLevel} is already scheduled for this department.` : `A semester named "${name}" is already scheduled for this department.`); }
      await client.query(`UPDATE academic_semesters SET name=$1,academic_level=$2,semester_type=$3,starts_on=$4,ends_on=$5 WHERE id=$6`, [name, academicLevel, semesterType, startsOn, endsOn, request.params.semesterId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'UPDATE_SEMESTER','academic_semester',$4,$5::jsonb,$6::jsonb)`, [membership.organizationId, semester.rows[0].department_id, request.actor.user.id, request.params.semesterId, JSON.stringify(semester.rows[0]), JSON.stringify({ name, academicLevel, semesterType, startsOn, endsOn })]);
      await client.query('COMMIT');
      return response.json({ updated: true, semesterType });
    } catch (cause) {
      await client.query('ROLLBACK');
      if (cause.code === '23505') return error(response, 409, cause.constraint === 'academic_semesters_department_level_idx' ? `Semester ${academicLevel} is already scheduled for this department.` : 'A semester with this name already exists in the department.');
      if (cause.code === '23514' || cause.code === '22007') return error(response, 400, 'Check the semester dates and number, then try again.');
      console.error('Semester update failed:', { code: cause.code, constraint: cause.constraint });
      return error(response, 500, 'Semester could not be saved. Please try again or contact support.');
    } finally { client.release(); }
  });

  router.delete('/academic/semesters/:semesterId', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    const reason = request.body?.reason?.trim();
    if (!reason || reason.length < 5) return error(response, 400, 'A removal reason of at least 5 characters is required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,is_active FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      const dependencies = await client.query(`SELECT
        EXISTS(SELECT 1 FROM course_offerings WHERE semester_id=$1 AND archived_at IS NULL) AS offerings,
        EXISTS(SELECT 1 FROM people WHERE semester_id=$1 AND archived_at IS NULL) AS students,
        EXISTS(SELECT 1 FROM semester_change_requests WHERE semester_id=$1 AND status='pending') AS requests`, [request.params.semesterId]);
      const used = dependencies.rows[0];
      if (used.offerings || used.students || used.requests) {
        await client.query('ROLLBACK');
        const links = [used.offerings && 'course offerings', used.students && 'students', used.requests && 'pending change requests'].filter(Boolean).join(', ');
        return error(response, 409, `Semester cannot be removed while it is linked to ${links}.`);
      }
      await client.query(`UPDATE academic_sections SET archived_at=COALESCE(archived_at,NOW()) WHERE semester_id=$1`, [request.params.semesterId]);
      await client.query(`UPDATE academic_semesters SET is_active=false,archived_at=NOW() WHERE id=$1`, [request.params.semesterId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'REMOVE_SEMESTER','academic_semester',$4,$5::jsonb,$6)`, [membership.organizationId, semester.rows[0].department_id, request.actor.user.id, request.params.semesterId, JSON.stringify(semester.rows[0]), reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester could not be removed.'); } finally { client.release(); }
  });

  router.post('/academic/sections', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Academic scheduling access required.');
    const code = String(request.body?.code || 'A').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_-]{0,9}$/.test(code)) return error(response, 400, 'Section must be a short code such as A, B, or C.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id,is_active FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL`, [request.body?.semesterId, scope.membership.organizationId, scope.departmentIds]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester is outside your authorized department scope.'); }
      if (!semester.rows[0].is_active) { await client.query('ROLLBACK'); return error(response, 409, 'Sections can only be added to an active semester.'); }
      await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A') ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, semester.rows[0].id]);
      const created = await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,$5) ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL RETURNING id,code`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, semester.rows[0].id, code]);
      await client.query('COMMIT');
      return response.status(201).json({ section: created.rows[0] });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Section already exists or could not be created.'); } finally { client.release(); }
  });

  router.get('/academic/semester-change-requests', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Academic scheduling access required.');
    try {
      const result = await db.query(`SELECT r.id,r.semester_id AS "semesterId",s.name AS "semesterName",r.department_id AS "departmentId",d.code AS "departmentCode",d.name AS "departmentName",r.proposed_starts_on AS "proposedStartsOn",r.proposed_ends_on AS "proposedEndsOn",r.reason,r.status,r.created_at AS "createdAt",r.review_reason AS "reviewReason" FROM semester_change_requests r JOIN academic_semesters s ON s.id=r.semester_id JOIN departments d ON d.id=r.department_id WHERE r.organization_id=$1 AND ($2::uuid[] IS NULL OR r.department_id=ANY($2)) ORDER BY r.created_at DESC`, [scope.membership.organizationId, scope.departmentIds]);
      return response.json({ requests: result.rows });
    } catch { return error(response, 503, 'Semester change requests could not be loaded.'); }
  });

  router.post('/academic/semesters/:semesterId/change-request', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope || !scope.departmentIds) return error(response, 403, 'Only a department administrator can request a semester change.');
    const { startsOn, endsOn, reason } = request.body || {};
    if (!startsOn || !endsOn || !reason?.trim()) return error(response, 400, 'New start date, end date, and a reason are required.');
    try {
      const semester = await db.query(`SELECT id,department_id FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND department_id=ANY($3) AND archived_at IS NULL`, [request.params.semesterId, scope.membership.organizationId, scope.departmentIds]);
      if (semester.rowCount !== 1) return error(response, 404, 'Semester not found in your assigned department.');
      const pending = await db.query(`SELECT 1 FROM semester_change_requests WHERE semester_id=$1 AND status='pending'`, [request.params.semesterId]);
      if (pending.rowCount) return error(response, 409, 'A change request is already pending for this semester.');
      const created = await db.query(`INSERT INTO semester_change_requests(id,organization_id,department_id,semester_id,requested_by_user_id,proposed_starts_on,proposed_ends_on,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, request.params.semesterId, request.actor.user.id, startsOn, endsOn, reason.trim()]);
      return response.status(201).json({ id: created.rows[0].id, status: 'pending' });
    } catch { return error(response, 409, 'Semester change request could not be created.'); }
  });

  router.post('/academic/semester-change-requests/:requestId/review', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role));
    if (!membership) return error(response, 403, 'Organization-admin access required.');
    const decision = request.body?.decision;
    if (!['approved','rejected'].includes(decision)) return error(response, 400, 'Decision must be approved or rejected.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const row = await client.query(`SELECT id,semester_id,proposed_starts_on,proposed_ends_on FROM semester_change_requests WHERE id=$1 AND organization_id=$2 AND status='pending' FOR UPDATE`, [request.params.requestId, membership.organizationId]);
      if (row.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Pending semester request not found.'); }
      if (decision === 'approved') await client.query(`UPDATE academic_semesters SET starts_on=$1,ends_on=$2 WHERE id=$3 AND organization_id=$4`, [row.rows[0].proposed_starts_on, row.rows[0].proposed_ends_on, row.rows[0].semester_id, membership.organizationId]);
      await client.query(`UPDATE semester_change_requests SET status=$1,reviewed_by_user_id=$2,reviewed_at=NOW(),review_reason=$3 WHERE id=$4`, [decision, request.actor.user.id, request.body.reason?.trim() || null, request.params.requestId]);
      await client.query('COMMIT');
      return response.json({ reviewed: true, status: decision });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester request review could not be completed.'); } finally { client.release(); }
  });

  router.patch('/academic/rooms/:roomId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const code = typeof request.body?.code === 'string' ? request.body.code.trim().toUpperCase() : '';
    const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    if (!code || !name) return error(response, 400, 'Room code and name are required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(`SELECT id,department_id,code,name,room_type,capacity,borrowable FROM rooms WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.roomId, scope.membership.organizationId, scope.departmentIds]);
      if (current.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Room not found in your authorized department.'); }
      const roomType=request.body?.roomType==='lab'?'lab':request.body?.roomType==='lecture'?'lecture':current.rows[0].room_type;
      const capacity=request.body?.capacity===undefined?current.rows[0].capacity:Number(request.body.capacity);
      const borrowable=request.body?.borrowable===undefined?current.rows[0].borrowable:request.body.borrowable===true;
      await client.query(`UPDATE rooms SET code=$1,name=$2,room_type=$3,capacity=$4,borrowable=$5 WHERE id=$6`, [code,name,roomType,capacity,borrowable,request.params.roomId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES($1,$2,$3,'UPDATE_ROOM','room',$4,$5::jsonb,$6::jsonb)`, [scope.membership.organizationId,current.rows[0].department_id,request.actor.user.id,request.params.roomId,JSON.stringify({ code: current.rows[0].code, name: current.rows[0].name }),JSON.stringify({ code, name })]);
      await client.query('COMMIT');
      return response.json({ room: { id: request.params.roomId, code, name,roomType,capacity,borrowable } });
    } catch (cause) {
      await client.query('ROLLBACK');
      return error(response, cause.code === '23505' ? 409 : 503, cause.code === '23505' ? 'Room code is already used in this organization.' : 'Room could not be updated.');
    } finally { client.release(); }
  });

  router.delete('/academic/rooms/:roomId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const reason = request.body?.reason?.trim();
    if (!reason) return error(response, 400, 'A reason is required to remove a room.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const room = await client.query(`SELECT id,department_id,code,name FROM rooms WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.roomId,membership.organizationId,departmentIds]);
      if (room.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Room not found in your authorized department.'); }
      const dependencies = await client.query(`SELECT
        EXISTS(SELECT 1 FROM timetable_entries WHERE room_id=$1 AND archived_at IS NULL) AS timetable,
        EXISTS(SELECT 1 FROM cameras WHERE room_id=$1 AND archived_at IS NULL) AS camera,
        EXISTS(SELECT 1 FROM class_sessions WHERE actual_room_id=$1 AND state IN ('scheduled','active','review')) AS session`, [request.params.roomId]);
      const used = dependencies.rows[0];
      if (used.timetable || used.camera || used.session) {
        await client.query('ROLLBACK');
        const links = [used.timetable && 'weekly timetable', used.camera && 'camera', used.session && 'unfinished class session'].filter(Boolean).join(', ');
        return error(response, 409, `Room cannot be removed while linked to: ${links}. Reassign or archive those records first.`);
      }
      await client.query('UPDATE rooms SET archived_at=NOW() WHERE id=$1', [request.params.roomId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES($1,$2,$3,'ARCHIVE_ROOM','room',$4,$5::jsonb,$6)`, [membership.organizationId,room.rows[0].department_id,request.actor.user.id,room.rows[0].id,JSON.stringify({code:room.rows[0].code,name:room.rows[0].name}),reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The room could not be removed because it is still required by academic records.');
    } finally { client.release(); }
  });

  router.patch('/academic/courses/:courseId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const departmentId = request.body?.departmentId;
    if (!departmentId) return error(response, 400, 'Select the department receiving this course customization.');
    const validation = validateCourseCustomization(request.body);
    if (validation.error) return error(response, 400, validation.error);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const department = await client.query(`SELECT id,name FROM departments WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR id=ANY($3)) AND archived_at IS NULL`, [departmentId,scope.membership.organizationId,scope.departmentIds]);
      if (department.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 403, 'You can customize courses only for your assigned department.'); }
      const course = await client.query(`SELECT c.id,c.department_id AS owner_department_id,c.scheduling_mode,COALESCE(custom.code,c.code) code,COALESCE(custom.title,c.title) title,COALESCE(custom.credit_hours,c.credit_hours) credit_hours,COALESCE(custom.delivery_type,c.delivery_type) delivery_type
        FROM courses c LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=$3 AND custom.organization_id=c.organization_id
        WHERE c.id=$1 AND c.organization_id=$2 AND c.archived_at IS NULL
          AND (c.department_id=$3 OR custom.course_id IS NOT NULL OR EXISTS(SELECT 1 FROM course_offerings co WHERE co.course_id=c.id AND co.department_id=$3))
        FOR UPDATE OF c`, [request.params.courseId,scope.membership.organizationId,departmentId]);
      if (course.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'This course is not available in the selected department.'); }
      const value = validation.value;
      if (String(course.rows[0].owner_department_id) !== String(departmentId) && value.schedulingMode !== course.rows[0].scheduling_mode) { await client.query('ROLLBACK'); return error(response,403,'Only the course-owning department can change whether a course is timetabled or supervised.'); }
      if (String(course.rows[0].owner_department_id) === String(departmentId)) await client.query(`UPDATE courses SET scheduling_mode=$1 WHERE id=$2`, [value.schedulingMode,request.params.courseId]);
      await client.query(`INSERT INTO department_course_customizations(organization_id,department_id,course_id,code,title,credit_hours,delivery_type,session_hours,sessions_per_week,updated_by_user_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(department_id,course_id) DO UPDATE SET code=EXCLUDED.code,title=EXCLUDED.title,credit_hours=EXCLUDED.credit_hours,delivery_type=EXCLUDED.delivery_type,session_hours=EXCLUDED.session_hours,sessions_per_week=EXCLUDED.sessions_per_week,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`, [scope.membership.organizationId,departmentId,request.params.courseId,value.code,value.title,value.creditHours,value.deliveryType,value.sessionHours,value.sessionsPerWeek,request.actor.user.id]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES($1,$2,$3,'CUSTOMIZE_DEPARTMENT_COURSE','department_course_customization',$4,$5::jsonb,$6::jsonb)`, [scope.membership.organizationId,departmentId,request.actor.user.id,`${request.params.courseId}:${departmentId}`,JSON.stringify({code:course.rows[0].code,title:course.rows[0].title,creditHours:Number(course.rows[0].credit_hours),deliveryType:course.rows[0].delivery_type}),JSON.stringify(value)]);
      await client.query('COMMIT');
      return response.json({ course: { id: request.params.courseId, departmentId, departmentName: department.rows[0].name, ...value, isCustomized: true } });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The department course customization could not be saved.');
    } finally { client.release(); }
  });

  router.delete('/academic/courses/:courseId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) return error(response, 400, 'Provide a removal reason between 5 and 500 characters.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const course = await client.query(`SELECT id,department_id,code,title FROM courses WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.courseId,scope.membership.organizationId,scope.departmentIds]);
      if (course.rowCount !== 1) { await client.query('ROLLBACK'); return error(response,404,'Course not found in your academic scope.'); }
      const usage = await client.query(`SELECT COUNT(*)::int count FROM course_offerings WHERE course_id=$1 AND archived_at IS NULL`, [request.params.courseId]);
      if (usage.rows[0].count > 0) { await client.query('ROLLBACK'); return error(response,409,'This course has active offerings. Archive or complete those offerings before removing the course.'); }
      await client.query('UPDATE courses SET archived_at=NOW() WHERE id=$1', [request.params.courseId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES($1,$2,$3,'ARCHIVE_COURSE','course',$4,$5::jsonb,$6)`, [scope.membership.organizationId,course.rows[0].department_id,request.actor.user.id,course.rows[0].id,JSON.stringify({code:course.rows[0].code,title:course.rows[0].title}),reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch { await client.query('ROLLBACK'); return error(response,409,'The course could not be removed safely.'); }
    finally { client.release(); }
  });

  router.get('/teacher/schedule', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    try {
      const automaticallyEnded = await transitionExpiredTeacherSessions(membership.organizationId, request.actor.user.id);
      const result = await db.query(`SELECT te.id, co.id AS "offeringId", COALESCE(custom.code,c.code) AS "courseCode", COALESCE(custom.title,c.title) AS "courseTitle", s.name AS semester, section.code AS "sectionCode",
          d.name AS department, r.id AS "roomId", r.code AS "roomCode", r.name AS "roomName", te.day_of_week AS "dayOfWeek",
          te.start_time::text AS "startTime", te.end_time::text AS "endTime", te.effective_from AS "effectiveFrom", te.effective_until AS "effectiveUntil",
          active.id AS "activeSessionId", active.state AS "sessionState", active.actual_end AS "activeEndsAt", active.teacher_editable_until AS "teacherEditableUntil",
          active.camera_id AS "activeCameraId", active.room_code AS "activeRoomCode", active.room_name AS "activeRoomName",
          to_char(NOW() AT TIME ZONE COALESCE(os.timezone,$3),'YYYY-MM-DD"T"HH24:MI') AS "organizationNow",
          COALESCE(os.timezone,$3) AS "organizationTimezone",
          json_build_object('dayStart',COALESCE(os.day_start::text,'08:00'),'dayEnd',COALESCE(os.day_end::text,'17:00'),'breakStart',COALESCE(os.break_start::text,'13:00'),'breakDurationMinutes',COALESCE(os.break_duration_minutes,60)) AS "daySettings"
        FROM teachers t JOIN course_offering_teachers cot ON cot.teacher_id=t.id JOIN course_offerings co ON co.id=cot.offering_id AND co.archived_at IS NULL
        JOIN timetable_entries te ON te.offering_id=co.id AND te.archived_at IS NULL JOIN courses c ON c.id=co.course_id
        LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id
        JOIN academic_semesters s ON s.id=co.semester_id JOIN academic_sections section ON section.id=te.section_id AND section.archived_at IS NULL JOIN departments d ON d.id=co.department_id JOIN rooms r ON r.id=te.room_id
        LEFT JOIN organization_settings os ON os.organization_id=te.organization_id
        LEFT JOIN LATERAL (
          SELECT cs.id,CASE WHEN cs.state='finalized' THEN 'submitted' ELSE cs.state END state,cs.actual_end,cs.camera_id,cs.teacher_editable_until,actual_room.code room_code,actual_room.name room_name
            FROM class_sessions cs JOIN rooms actual_room ON actual_room.id=cs.actual_room_id
           WHERE cs.timetable_entry_id=te.id AND (cs.state IN ('active','review') OR (cs.state='finalized' AND cs.teacher_editable_until>NOW()))
           ORDER BY cs.created_at DESC LIMIT 1
        ) active ON TRUE
        WHERE t.user_id=$1 AND t.organization_id=$2 AND t.archived_at IS NULL ORDER BY te.day_of_week,te.start_time,c.code`, [request.actor.user.id,membership.organizationId,DEFAULT_ORGANIZATION_TIMEZONE]);
      const rooms = await db.query(`SELECT r.id,r.code,r.name,c.id AS "cameraId" FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.purpose='attendance' AND c.enabled AND c.archived_at IS NULL WHERE r.organization_id=$1 AND r.archived_at IS NULL ORDER BY r.code`, [membership.organizationId]);
      const sessions = await db.query(`SELECT cs.id AS "sessionId",cs.offering_id AS "offeringId",cs.timetable_entry_id AS "timetableEntryId",
          cs.class_number AS "classNumber",cs.state,cs.scheduled_start AS "scheduledStart",cs.actual_start AS "actualStart",cs.actual_end AS "actualEnd",
          cs.teacher_editable_until AS "teacherEditableUntil",r.code AS "roomCode",r.name AS "roomName",
          COUNT(ar.student_id)::int AS "studentCount",
          COUNT(ar.student_id) FILTER (WHERE ar.status='present')::int AS present,
          COUNT(ar.student_id) FILTER (WHERE ar.status='late')::int AS late,
          COUNT(ar.student_id) FILTER (WHERE ar.status='absent')::int AS absent,
          COUNT(ar.student_id) FILTER (WHERE ar.status='excused')::int AS excused,
          COUNT(ar.student_id) FILTER (WHERE ar.status='unresolved')::int AS unresolved
        FROM class_sessions cs JOIN course_offering_teachers cot ON cot.offering_id=cs.offering_id JOIN teachers t ON t.id=cot.teacher_id JOIN rooms r ON r.id=cs.actual_room_id
        LEFT JOIN attendance_records ar ON ar.session_id=cs.id
        WHERE t.user_id=$1 AND cs.organization_id=$2 AND cs.state<>'deleted'
        GROUP BY cs.id,r.code,r.name ORDER BY cs.offering_id,cs.class_number`, [request.actor.user.id,membership.organizationId]);
      const approvedCourses = await db.query(`SELECT c.id,c.code,c.title,d.code AS "departmentCode",d.name AS "departmentName",
          (SELECT string_agg(DISTINCT assigned_person.name,', ')
             FROM course_offerings assigned
             JOIN timetable_entries assigned_entry ON assigned_entry.offering_id=assigned.id AND assigned_entry.archived_at IS NULL
             JOIN teachers assigned_teacher ON assigned_teacher.id=assigned.teacher_id
             JOIN people assigned_person ON assigned_person.id=assigned_teacher.person_id
            WHERE assigned.organization_id=t.organization_id AND assigned.course_id=c.id AND assigned.archived_at IS NULL
              AND assigned.teacher_id<>t.id) AS "assignedTeacherNames"
        FROM teachers t JOIN teacher_course_qualifications qualification ON qualification.teacher_id=t.id
        JOIN courses c ON c.id=qualification.course_id AND c.archived_at IS NULL
        JOIN departments d ON d.id=c.department_id AND d.archived_at IS NULL
        WHERE t.user_id=$1 AND t.organization_id=$2 AND t.archived_at IS NULL ORDER BY d.code,c.code`, [request.actor.user.id,membership.organizationId]);
      return response.json({ timetable: result.rows, approvedCourses: approvedCourses.rows, rooms: rooms.rows, sessions: sessions.rows, automaticallyEnded, maximumClasses: attendanceTestingMode ? null : 16, testingMode: attendanceTestingMode });
    } catch { return error(response, 503, 'Teacher schedule could not be loaded.'); }
  });

  router.get('/teacher/gradebook/:offeringId', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    try{
      const offering=await db.query(`SELECT DISTINCT co.id,COALESCE(custom.code,c.code) AS "courseCode",COALESCE(custom.title,c.title) AS "courseTitle",COALESCE(custom.delivery_type,c.delivery_type) AS "deliveryType",s.name AS semester,p.name AS "teacherName",submission.first_submitted_at AS "firstSubmittedAt",submission.editable_until AS "editableUntil" FROM course_offerings co JOIN course_offering_teachers cot ON cot.offering_id=co.id JOIN teachers t ON t.id=cot.teacher_id JOIN people p ON p.id=t.person_id JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN academic_semesters s ON s.id=co.semester_id LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id]);
      if(offering.rowCount!==1)return error(response,404,'Assigned course was not found.');
      const students=await db.query(`SELECT p.id,p.name,p.registration_number AS "registrationNumber",p.batch_number AS "batchNumber" FROM course_enrollments ce JOIN people p ON p.id=ce.student_id WHERE ce.offering_id=$1 AND ce.dropped_at IS NULL AND p.archived_at IS NULL ORDER BY p.registration_number,p.name`,[request.params.offeringId]);
      const scoreTable=offering.rows[0].deliveryType==='lab'?'lab_scores':'assessment_scores';const scores=await db.query(`SELECT student_id AS "studentId",component_code AS "componentCode",score::float,max_score::float AS "maxScore" FROM ${scoreTable} WHERE offering_id=$1`,[request.params.offeringId]);
      return response.json({offering:offering.rows[0],students:students.rows.map((student)=>({...student,scores:scores.rows.filter((score)=>score.studentId===student.id)})),maximums:offering.rows[0].deliveryType==='lab'?{task:1.5625,lab_paper:25,viva:50}:{quiz:2.5,assignment:3,mid:25,final:50},editable:teacherCanEdit(offering.rows[0].editableUntil)});
    }catch{return error(response,503,'Course gradebook could not be loaded.');}
  });

  router.put('/teacher/gradebook/:offeringId/scores', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    const lectureMaximums={quiz1:2.5,quiz2:2.5,quiz3:2.5,quiz4:2.5,assignment1:3,assignment2:3,assignment3:3,assignment4:3,mid:25,final:50};
    const labMaximums={...Object.fromEntries(Array.from({length:16},(_,index)=>[`task${String(index+1).padStart(2,'0')}`,1.5625])),lab_paper:25,viva:50};
    const {studentId,componentCode}=request.body||{};const score=Number(request.body?.score);
    const client=await db.connect();try{await client.query('BEGIN');
      const allowed=await client.query(`SELECT co.department_id,COALESCE(custom.delivery_type,c.delivery_type) delivery_type,submission.editable_until FROM course_offerings co JOIN course_offering_teachers cot ON cot.offering_id=co.id JOIN teachers t ON t.id=cot.teacher_id JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN course_enrollments ce ON ce.offering_id=co.id AND ce.student_id=$4 AND ce.dropped_at IS NULL LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id,studentId]);
      if(allowed.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Student is not enrolled in your assigned course.');}
      if(allowed.rows[0].editable_until&&new Date(allowed.rows[0].editable_until)<=new Date()){await client.query('ROLLBACK');return error(response,423,'The 24-hour teacher editing window has closed. Contact your department administrator.');}
      const isLab=allowed.rows[0].delivery_type==='lab';const maximum=(isLab?labMaximums:lectureMaximums)[componentCode];if(!maximum||!Number.isFinite(score)||score<0||score>maximum){await client.query('ROLLBACK');return error(response,400,'Score is outside the allowed maximum.');}
      const table=isLab?'lab_scores':'assessment_scores';await client.query(`INSERT INTO ${table} (offering_id,student_id,component_code,score,max_score,updated_by_user_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (offering_id,student_id,component_code) DO UPDATE SET score=EXCLUDED.score,max_score=EXCLUDED.max_score,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`,[request.params.offeringId,studentId,componentCode,score,maximum,request.actor.user.id]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'UPDATE_SCORE','assessment_score',$4,$5::jsonb)`,[membership.organizationId,allowed.rows[0].department_id,request.actor.user.id,`${request.params.offeringId}:${studentId}:${componentCode}`,JSON.stringify({componentCode,score,maxScore:maximum})]);
      await client.query('COMMIT');return response.json({saved:true,studentId,componentCode,score,maxScore:maximum});
    }catch{await client.query('ROLLBACK');return error(response,409,'Score could not be saved.');}finally{client.release();}
  });

  router.post('/teacher/gradebook/:offeringId/submit', async (request,response)=>{
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    const owned=await db.query(`SELECT co.id,co.department_id FROM course_offerings co JOIN course_offering_teachers cot ON cot.offering_id=co.id JOIN teachers t ON t.id=cot.teacher_id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id]);if(owned.rowCount!==1)return error(response,409,'Use the policy-based assessment workspace for this course.');
    try{const result=await db.query(`INSERT INTO gradebook_submissions(offering_id,first_submitted_at,editable_until,submitted_by_user_id) VALUES($1,NOW(),NOW()+INTERVAL '24 hours',$2) ON CONFLICT(offering_id) DO NOTHING RETURNING first_submitted_at AS "firstSubmittedAt",editable_until AS "editableUntil"`,[request.params.offeringId,request.actor.user.id]);if(!result.rowCount)return error(response,409,'Results were already submitted; the original 24-hour window cannot be restarted.');await db.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES($1,$2,$3,'SUBMIT_GRADEBOOK','course_offering',$4)`,[membership.organizationId,owned.rows[0].department_id,request.actor.user.id,request.params.offeringId]);return response.status(201).json(result.rows[0]);}catch{return error(response,409,'Results could not be submitted.');}
  });

  router.get('/academic/gradebook/:offeringId',async(request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');
    try{
      const offering=await db.query(`SELECT co.id,COALESCE(custom.code,c.code) AS "courseCode",COALESCE(custom.title,c.title) AS "courseTitle",COALESCE(custom.delivery_type,c.delivery_type) AS "deliveryType",s.name AS semester,t.user_id AS "teacherUserId",p.name AS "teacherName",submission.first_submitted_at AS "firstSubmittedAt",submission.editable_until AS "editableUntil" FROM course_offerings co JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN academic_semesters s ON s.id=co.semester_id JOIN teachers t ON t.id=co.teacher_id JOIN people p ON p.id=t.person_id LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND ($3::uuid[] IS NULL OR co.department_id=ANY($3)) AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,scope.membership.organizationId,scope.departmentIds]);
      if(offering.rowCount!==1)return error(response,404,'Course was not found in your academic scope.');
      const students=await db.query(`SELECT p.id,p.name,p.registration_number AS "registrationNumber",p.batch_number AS "batchNumber" FROM course_enrollments ce JOIN people p ON p.id=ce.student_id WHERE ce.offering_id=$1 AND ce.dropped_at IS NULL AND p.archived_at IS NULL ORDER BY p.registration_number,p.name`,[request.params.offeringId]);
      const table=offering.rows[0].deliveryType==='lab'?'lab_scores':'assessment_scores';const scores=await db.query(`SELECT student_id AS "studentId",component_code AS "componentCode",score::float,max_score::float AS "maxScore" FROM ${table} WHERE offering_id=$1`,[request.params.offeringId]);
      const editableUntil=offering.rows[0].editableUntil;return response.json({offering:offering.rows[0],students:students.rows.map(student=>({...student,scores:scores.rows.filter(score=>score.studentId===student.id)})),maximums:offering.rows[0].deliveryType==='lab'?{task:1.5625,lab_paper:25,viva:50}:{quiz:2.5,assignment:3,mid:25,final:50},editable:false,canCorrect:administratorCanCorrect(editableUntil)});
    }catch{return error(response,503,'Administrative gradebook could not be loaded.');}
  });

  router.put('/academic/gradebook/:offeringId/scores',async(request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A correction reason is required.');
    const {studentId,componentCode}=request.body||{};const score=Number(request.body?.score);const lecture={quiz1:2.5,quiz2:2.5,quiz3:2.5,quiz4:2.5,assignment1:3,assignment2:3,assignment3:3,assignment4:3,mid:25,final:50};const lab={...Object.fromEntries(Array.from({length:16},(_,i)=>[`task${String(i+1).padStart(2,'0')}`,1.5625])),lab_paper:25,viva:50};
    const client=await db.connect();try{await client.query('BEGIN');const row=await client.query(`SELECT co.department_id,COALESCE(custom.delivery_type,c.delivery_type) delivery_type,COALESCE(custom.code,c.code) course_code,COALESCE(custom.title,c.title) course_title,t.user_id teacher_user_id,p.name student_name,p.registration_number FROM course_offerings co JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN teachers t ON t.id=co.teacher_id JOIN course_enrollments ce ON ce.offering_id=co.id AND ce.student_id=$4 AND ce.dropped_at IS NULL JOIN people p ON p.id=ce.student_id JOIN gradebook_submissions gs ON gs.offering_id=co.id AND gs.editable_until<=NOW() WHERE co.id=$1 AND co.organization_id=$2 AND ($3::uuid[] IS NULL OR co.department_id=ANY($3)) AND co.policy_id IS NULL`,[request.params.offeringId,scope.membership.organizationId,scope.departmentIds,studentId]);if(row.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Use the policy-based workspace, or wait until the legacy editing window closes.');}const maximum=(row.rows[0].delivery_type==='lab'?lab:lecture)[componentCode];if(!maximum||!Number.isFinite(score)||score<0||score>maximum){await client.query('ROLLBACK');return error(response,400,'Score is outside the allowed maximum.');}const table=row.rows[0].delivery_type==='lab'?'lab_scores':'assessment_scores';const previous=await client.query(`SELECT score::float,max_score::float FROM ${table} WHERE offering_id=$1 AND student_id=$2 AND component_code=$3 FOR UPDATE`,[request.params.offeringId,studentId,componentCode]);const before=previous.rows[0]?.score??null;await client.query(`INSERT INTO ${table}(offering_id,student_id,component_code,score,max_score,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(offering_id,student_id,component_code) DO UPDATE SET score=EXCLUDED.score,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`,[request.params.offeringId,studentId,componentCode,score,maximum,request.actor.user.id]);const change=`${row.rows[0].course_code} · ${row.rows[0].registration_number||row.rows[0].student_name} · ${componentCode}: ${before??'not entered'} → ${score}/${maximum}. Reason: ${reason}`;await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'GRADE_CORRECTION',$3,'course_offering',$4)`,[scope.membership.organizationId,row.rows[0].teacher_user_id,change,request.params.offeringId]);if(['owner','org_admin'].includes(scope.membership.role))await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) SELECT $1,m."userId",'GRADE_CORRECTION',$2,'course_offering',$3 FROM department_admin_assignments a JOIN member m ON m.id=a.member_id WHERE a.department_id=$4`,[scope.membership.organizationId,change,request.params.offeringId,row.rows[0].department_id]);await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'ADMIN_SCORE_CORRECTION','assessment_score',$4,$5::jsonb,$6::jsonb,$7)`,[scope.membership.organizationId,row.rows[0].department_id,request.actor.user.id,`${request.params.offeringId}:${studentId}:${componentCode}`,JSON.stringify({score:before}),JSON.stringify({score,maxScore:maximum,studentId,componentCode}),reason]);await client.query('COMMIT');return response.json({saved:true,before,after:score});}catch{await client.query('ROLLBACK');return error(response,409,'Correction could not be saved.');}finally{client.release();}
  });

  
  router.put('/academic/sessions/:sessionId/attendance', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic administration is not available.');
    // academicActor also admits security-only organizations; attendance needs its own module.
    if (!scope.membership.attendanceEnabled) return error(response, 403, 'The attendance module is not active for this organization.');
    const reason = request.body?.reason?.trim();
    if (!reason) return error(response, 400, 'A correction reason is required.');
    // FR-ATTEND-OVERRIDE-008 (SQA D11): same bound as the teacher review reason.
    if (reason.length > MAX_ATTENDANCE_REASON_LENGTH) return error(response, 400, `The correction reason must be ${MAX_ATTENDANCE_REASON_LENGTH} characters or fewer.`);
    const records = Array.isArray(request.body?.records) ? request.body.records : [];
    if (!records.length || records.some((x) => !['present', 'absent', 'late', 'excused'].includes(x.status))) {
      return error(response, 400, 'Valid attendance records are required.');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const owned = await client.query(
        `SELECT cs.department_id, t.user_id as teacher_user_id 
           FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id 
          WHERE cs.id=$1 AND cs.organization_id=$2 AND ($3::uuid[] IS NULL OR cs.department_id=ANY($3)) 
            AND cs.state='finalized' AND cs.teacher_editable_until<=NOW() FOR UPDATE`,
        [request.params.sessionId, scope.membership.organizationId, scope.departmentIds]
      );
      if (owned.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 409, 'The teacher can edit this attendance for 48 hours after submission. Administrative correction becomes available when that window closes.');
      }
      const before = [];
      for (const item of records) {
        // Camera evidence (live_match, first seen, similarity) is preserved; the
        // correction is recorded in status, reviewer, reason and the audit trail.
        const previous = await client.query(
          `SELECT status, evidence_status FROM attendance_records WHERE session_id=$1 AND student_id=$2 FOR UPDATE`,
          [request.params.sessionId, item.studentId]
        );
        if (previous.rowCount !== 1) throw new Error('Student is outside this session.');
        before.push({ studentId: item.studentId, status: previous.rows[0].status, evidenceStatus: previous.rows[0].evidence_status });
        await client.query(
          `UPDATE attendance_records SET status=$1, reviewed_by_user_id=$2, review_reason=$3, updated_at=NOW()
            WHERE session_id=$4 AND student_id=$5`,
          [item.status, request.actor.user.id, reason, request.params.sessionId, item.studentId]
        );
      }
      await client.query(
        `INSERT INTO user_notifications(organization_id, recipient_user_id, kind, message, target_type, target_id) 
         VALUES($1, $2, 'ATTENDANCE_CORRECTION', $3, 'class_session', $4)`,
        [scope.membership.organizationId, owned.rows[0].teacher_user_id, `Attendance was corrected by an administrator. Reason: ${reason}`, request.params.sessionId]
      );
      if (['owner', 'org_admin'].includes(scope.membership.role)) {
        await client.query(
          `INSERT INTO user_notifications(organization_id, recipient_user_id, kind, message, target_type, target_id) 
           SELECT $1, m."userId", 'ATTENDANCE_CORRECTION', $2, 'class_session', $3 
             FROM department_admin_assignments a JOIN member m ON m.id=a.member_id 
            WHERE a.department_id=$4`,
          [scope.membership.organizationId, `An organization administrator corrected attendance. Reason: ${reason}`, request.params.sessionId, owned.rows[0].department_id]
        );
      }
      await client.query(
        `INSERT INTO tenant_audit_events(organization_id, department_id, actor_user_id, action, target_type, target_id, before_values, after_values, reason)
         VALUES($1, $2, $3, 'ADMIN_ATTENDANCE_CORRECTION', 'class_session', $4, $5::jsonb, $6::jsonb, $7)`,
        [scope.membership.organizationId, owned.rows[0].department_id, request.actor.user.id, request.params.sessionId,
          JSON.stringify({ records: before }), JSON.stringify({ records: records.map(({ studentId, status }) => ({ studentId, status })) }), reason]
      );
      await client.query('COMMIT');
      return response.json({ updated: records.length });
    } catch (e) {
      await client.query('ROLLBACK');
      return error(response, 409, 'Correction could not be saved.');
    } finally {
      client.release();
    }
  });

  router.get('/notifications', async (request, response) => {
    try {
      const rows = await db.query(
        `SELECT id::text, kind, message, target_type AS "targetType", target_id AS "targetId", created_at AS "createdAt", read_at AS "readAt" 
           FROM user_notifications WHERE recipient_user_id=$1
          ORDER BY created_at DESC LIMIT 50`,
        [request.actor.user.id]
      );
      return response.json({ notifications: rows.rows });
    } catch (e) {
      console.error(e);
      return error(response, 503, 'Notifications could not be loaded.');
    }
  });
  router.patch('/notifications/:notificationId/read', async (request, response) => {
    const result = await db.query(
      `UPDATE user_notifications SET read_at=COALESCE(read_at,NOW())
        WHERE id=$1 AND recipient_user_id=$2 RETURNING id::text,read_at AS "readAt"`,
      [request.params.notificationId, request.actor.user.id],
    );
    if (result.rowCount !== 1) return error(response, 404, 'Notification not found.');
    return response.json(result.rows[0]);
  });

  router.get('/announcements', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin', 'teacher', 'student'].includes(item.role));
    if (!membership) return error(response, 403, 'Announcement access is not available.');
    try {
      const departments = membership.role === 'department_admin'
        ? await db.query(`SELECT d.id::text,d.name,d.code FROM department_admin_assignments a JOIN departments d ON d.id=a.department_id WHERE a.member_id=$1 AND d.archived_at IS NULL ORDER BY d.name`, [membership.memberId])
        : { rows: [] };
      const inbox = await db.query(
        `SELECT a.id::text,a.message,a.target_role AS "targetRole",a.created_at AS "createdAt",
                d.name AS "departmentName",u.name AS "senderName",n.id::text AS "notificationId",n.read_at AS "readAt"
           FROM user_notifications n JOIN announcements a ON a.id::text=n.target_id
           JOIN "user" u ON u.id=a.sender_user_id LEFT JOIN departments d ON d.id=a.department_id
          WHERE n.recipient_user_id=$1 AND n.kind='ANNOUNCEMENT' ORDER BY a.created_at DESC LIMIT 100`,
        [request.actor.user.id],
      );
      const sent = announcementAudienceFor(membership.role) ? await db.query(
        `SELECT a.id::text,a.message,a.target_role AS "targetRole",a.created_at AS "createdAt",d.name AS "departmentName",
                COUNT(n.id)::int AS "recipientCount"
           FROM announcements a LEFT JOIN departments d ON d.id=a.department_id
           LEFT JOIN user_notifications n ON n.kind='ANNOUNCEMENT' AND n.target_id=a.id::text
          WHERE a.sender_user_id=$1 AND a.organization_id=$2 GROUP BY a.id,d.name ORDER BY a.created_at DESC LIMIT 100`,
        [request.actor.user.id, membership.organizationId],
      ) : { rows: [] };
      return response.json({ audienceRole: announcementAudienceFor(membership.role), audienceRoles: announcementAudiencesFor(membership.role), departments: departments.rows, inbox: inbox.rows, sent: sent.rows });
    } catch {
      return error(response, 503, 'Announcements could not be loaded.');
    }
  });

  router.post('/announcements', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin'].includes(item.role));
    if (!membership) return error(response, 403, 'Only organization and department administrators may send announcements.');
    const input = validateAnnouncementInput(request.body, membership.role);
    if (input.error) return error(response, input.error.includes('only to') ? 403 : 400, input.error);
    const departmentId = membership.role === 'department_admin' ? request.body?.departmentId : null;
    if (membership.role === 'department_admin' && !departmentId) return error(response, 400, 'Select one of your assigned departments.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      if (departmentId) {
        const allowed = await client.query(`SELECT 1 FROM department_admin_assignments WHERE member_id=$1 AND department_id=$2`, [membership.memberId, departmentId]);
        if (allowed.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 403, 'You may announce only within an assigned department.'); }
      }
      const id = randomUUID();
      await client.query(
        `INSERT INTO announcements (id, organization_id, department_id, semester_id, sender_user_id, target_role, message) 
         VALUES ($1, $2, $3, NULL, $4, $5, $6)`,
        [id, membership.organizationId, departmentId, request.actor.user.id, input.targetRole, input.message]
      );
      const recipients = input.targetRole === 'department_admin'
        ? await client.query(`SELECT DISTINCT m."userId" AS id FROM member m WHERE m."organizationId"=$1 AND m.role='department_admin'`, [membership.organizationId])
        : input.targetRole === 'teacher'
          ? await client.query(`SELECT DISTINCT t.user_id AS id FROM teachers t WHERE t.organization_id=$1 AND t.department_id=$2 AND t.archived_at IS NULL AND t.user_id IS NOT NULL`, [membership.organizationId, departmentId])
          : await client.query(`SELECT DISTINCT p.user_id AS id FROM people p WHERE p.organization_id=$1 AND p.department_id=$2 AND p.person_type='student' AND p.archived_at IS NULL AND p.user_id IS NOT NULL`, [membership.organizationId, departmentId]);
      for (const recipient of recipients.rows) {
        await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'ANNOUNCEMENT',$3,'announcement',$4)`, [membership.organizationId, recipient.id, input.message, id]);
      }
      await client.query(`INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type, target_id, after_values) VALUES ($1, $2, $3, 'CREATE_ANNOUNCEMENT', 'announcement', $4, $5::jsonb)`, [membership.organizationId, departmentId, request.actor.user.id, id, JSON.stringify({ targetRole: input.targetRole, recipientCount: recipients.rowCount })]);
      await client.query('COMMIT');
      return response.status(201).json({ id, targetRole: input.targetRole, recipientCount: recipients.rowCount });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'Announcement could not be sent.');
    } finally {
      client.release();
    }
  });


  router.post('/teacher/sessions/start', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const client = await db.connect();
    try { await client.query('BEGIN');
      const row = await client.query(`SELECT co.id offering_id,co.policy_id,te.id,te.department_id,te.room_id,te.day_of_week,te.start_time,te.end_time,te.effective_from::text effective_from,te.effective_until::text effective_until,t.id teacher_id,
          semester.active_weekdays,
          COALESCE(os.timezone,$6) timezone,
          COALESCE(os.day_start::text,'08:00') day_start,COALESCE(os.day_end::text,'17:00') day_end,
          COALESCE(os.break_start::text,'13:00') break_start,COALESCE(os.break_duration_minutes,60) break_duration_minutes
        FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id JOIN course_offering_teachers cot ON cot.offering_id=co.id JOIN teachers t ON t.id=cot.teacher_id
        JOIN academic_semesters semester ON semester.id=co.semester_id AND semester.is_active AND semester.archived_at IS NULL
        LEFT JOIN organization_settings os ON os.organization_id=te.organization_id
        WHERE te.id=$1 AND te.organization_id=$2 AND t.user_id=$3 AND te.archived_at IS NULL AND co.archived_at IS NULL
          AND ($5::boolean OR ($4::date >= te.effective_from AND (te.effective_until IS NULL OR $4::date <= te.effective_until)))
        FOR UPDATE OF te,co`, [request.body.timetableEntryId,membership.organizationId,request.actor.user.id,request.body.scheduledDate,attendanceTestingMode,DEFAULT_ORGANIZATION_TIMEZONE]);
      if (row.rowCount!==1) { await client.query('ROLLBACK'); return error(response,404,'Choose a date within this course timetable period.'); }
      const item=row.rows[0]; const roomId=request.body.actualRoomId||item.room_id;
      const room=await client.query(`SELECT r.id,c.id camera_id,c.source_type camera_source_type,c.name camera_name FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.purpose='attendance' AND c.enabled AND c.archived_at IS NULL WHERE r.id=$1 AND r.organization_id=$2 AND r.archived_at IS NULL ORDER BY c.created_at DESC NULLS LAST,c.id`,[roomId,membership.organizationId]);
      if(!room.rowCount){await client.query('ROLLBACK');return error(response,409,'Selected room is unavailable.');}
      const captureMode=request.body.captureMode||'teacher_device';
      let selectedCamera;
      try {
        selectedCamera=selectAttendanceCamera(room.rows.filter((candidate)=>candidate.camera_id).map((candidate)=>({id:candidate.camera_id,sourceType:candidate.camera_source_type,name:candidate.camera_name})),captureMode);
      } catch (cause) {
        await client.query('ROLLBACK');
        return error(response,cause.message.startsWith('Choose the room camera')?400:409,cause.message);
      }
      if(selectedCamera&&selectedCamera.sourceType!=='browser'){
        const device=await client.query(`SELECT last_seen_at AS "lastSeenAt",NOW() AS "now" FROM edge_devices WHERE camera_id=$1 AND organization_id=$2 AND enabled AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,[selectedCamera.id,membership.organizationId]);
        try { assertRoomCameraReachable(selectedCamera,device.rows[0]||null,device.rows[0]?.now||new Date()); }
        catch(cause){await client.query('ROLLBACK');return error(response,409,cause instanceof AttendanceSessionPolicyError?cause.message:'The room camera is not reachable. Use your device camera.');}
      }
      const scheduledDate=request.body.scheduledDate;
      const times=await client.query(`SELECT (($1::date+$2::time) AT TIME ZONE $4) scheduled_start,(($1::date+$3::time) AT TIME ZONE $4) scheduled_end,
        CASE WHEN $5::text='' THEN (($1::date+$2::time) AT TIME ZONE $4) ELSE ($5::timestamp AT TIME ZONE $4) END actual_start,
        CASE WHEN $6::text='' THEN (($1::date+$3::time) AT TIME ZONE $4) ELSE ($6::timestamp AT TIME ZONE $4) END actual_end,
        (CASE WHEN $5::text='' THEN $1::date ELSE $5::timestamp::date END)::text actual_date,
        EXTRACT(ISODOW FROM CASE WHEN $5::text='' THEN ($1::date+$2::time)::timestamp ELSE $5::timestamp END)::int actual_day_of_week,
        CASE WHEN $5::text='' THEN $2::time ELSE $5::timestamp::time END::text actual_start_time,
        CASE WHEN $6::text='' THEN $3::time ELSE $6::timestamp::time END::text actual_end_time`,[scheduledDate,item.start_time,item.end_time,item.timezone,request.body.actualStart||'',request.body.actualEnd||'']);
      const actualStart=times.rows[0].actual_start; const actualEnd=times.rows[0].actual_end;
      const actualDate=String(times.rows[0].actual_date).slice(0,10);
      if (!attendanceTestingMode) {
        try { validateActiveTeachingDay({actualDayOfWeek:times.rows[0].actual_day_of_week,activeWeekdays:item.active_weekdays,actualDate,effectiveFrom:String(item.effective_from).slice(0,10),effectiveUntil:item.effective_until?String(item.effective_until).slice(0,10):null}); }
        catch(cause){await client.query('ROLLBACK');return error(response,400,cause instanceof AttendanceSessionPolicyError?cause.message:'The class day is not active.');}
      }
      try { validateActiveClassWindow({actualStart,actualEnd}); }
      catch(cause){await client.query('ROLLBACK');return error(response,400,cause instanceof AttendanceSessionPolicyError?cause.message:'The class date or time is not valid.');}
      if (!attendanceTestingMode) {
        try { validateTeachingHours({actualStartTime:times.rows[0].actual_start_time,actualEndTime:times.rows[0].actual_end_time,dayStart:item.day_start,dayEnd:item.day_end,breakStart:item.break_start,breakDurationMinutes:item.break_duration_minutes}); }
        catch(cause){await client.query('ROLLBACK');return error(response,400,cause instanceof AttendanceSessionPolicyError?cause.message:'The class time is outside teaching hours.');}
        try { validateScheduledWeekday({entryDayOfWeek:item.day_of_week,actualDayOfWeek:times.rows[0].actual_day_of_week}); }
        catch(cause){await client.query('ROLLBACK');return error(response,409,cause instanceof AttendanceSessionPolicyError?cause.message:'This class is not timetabled for today.');}
      }
      const changed=String(roomId)!==String(item.room_id)
        || actualStart.getTime()!==times.rows[0].scheduled_start.getTime()
        || actualEnd.getTime()!==times.rows[0].scheduled_end.getTime();
      if(changed&&!request.body.overrideReason?.trim()){await client.query('ROLLBACK');return error(response,400,'A reason is required for room or time changes.');}
      await lockResource(client,'teacher',item.teacher_id);
      await lockResource(client,'offering',item.offering_id);
      await lockResource(client,'room',roomId);
      if(selectedCamera?.id)await lockResource(client,'camera',selectedCamera.id);
      // A class whose end time has passed must not block this start while the sweep is pending.
      await expireFinishedSessions(client,{organizationId:membership.organizationId,teacherId:item.teacher_id,roomId,cameraId:selectedCamera?.id||null});
      const teacherActive=await client.query(`SELECT cs.id,cs.actual_end,COALESCE(custom.code,c.code) course_code
          FROM class_sessions cs JOIN course_offerings co ON co.id=cs.offering_id JOIN courses c ON c.id=co.course_id
          LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id
         WHERE cs.teacher_id=$1 AND cs.organization_id=$2 AND cs.state='active' AND cs.actual_end>NOW()
         LIMIT 1`,[item.teacher_id,membership.organizationId]);
      if(teacherActive.rowCount){await client.query('ROLLBACK');return error(response,409,`You already have an active ${teacherActive.rows[0].course_code} class. Stop it before starting another class, or wait until ${teacherActive.rows[0].actual_end.toISOString()} for automatic timeout.`);}
      const sequence=await nextClassNumber(client,item.offering_id);
      const classNumber=sequence.classNumber;
      if(!attendanceTestingMode&&sequence.capReached){await client.query('ROLLBACK');return error(response,409,`All ${MAX_CLASSES_PER_OFFERING} classes for this semester have already been held. Rejected or deleted classes do not count. Open attendance history to review them.`);}
      const roomConflict=await findTimetableRoomConflict(client,{organizationId:membership.organizationId,roomId,offeringId:item.offering_id,actualDate,dayOfWeek:times.rows[0].actual_day_of_week,startTime:times.rows[0].actual_start_time,endTime:times.rows[0].actual_end_time});
      if(roomConflict){await client.query('ROLLBACK');return error(response,409,`The timetable gives this room to ${roomConflict.course_code} from ${roomConflict.start_time.slice(0,5)} to ${roomConflict.end_time.slice(0,5)}. Choose another room or a time outside that class.`);}
      const occupied=await client.query(`SELECT cs.id,cs.actual_end,r.code room_code
          FROM class_sessions cs JOIN rooms r ON r.id=cs.actual_room_id
         WHERE cs.actual_room_id=$1 AND cs.organization_id=$2 AND cs.state='active' AND cs.actual_end>NOW()
         LIMIT 1`,[roomId,membership.organizationId]);
      if(occupied.rowCount){await client.query('ROLLBACK');return error(response,409,`Room ${occupied.rows[0].room_code} is being used by an active class. Choose another room, or wait until ${occupied.rows[0].actual_end.toISOString()} for automatic timeout.`);}
      const sessionId=randomUUID();
      const assignedCameraId=selectedCamera?.id||null;
      await syncOfferingRoster(client,item.offering_id);
      await client.query(`INSERT INTO class_sessions (id,organization_id,department_id,timetable_entry_id,offering_id,class_number,teacher_id,scheduled_room_id,actual_room_id,camera_id,scheduled_start,scheduled_end,actual_start,actual_end,state,override_reason,started_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$16)`,[sessionId,membership.organizationId,item.department_id,item.id,item.offering_id,classNumber,item.teacher_id,item.room_id,roomId,assignedCameraId,times.rows[0].scheduled_start,times.rows[0].scheduled_end,actualStart,actualEnd,request.body.overrideReason?.trim()||null,request.actor.user.id]);
      await client.query('UPDATE class_sessions SET policy_id=$1 WHERE id=$2',[item.policy_id,sessionId]);
      // Roster is per offering: students carry no section membership yet, so it cannot be narrowed to te.section_id.
      const roster=await client.query(`INSERT INTO attendance_records (session_id,student_id,status,evidence_status) SELECT $1,ce.student_id,'unresolved',${ROSTER_EVIDENCE_SQL} FROM course_enrollments ce JOIN course_offerings co ON co.id=ce.offering_id WHERE co.id=(SELECT offering_id FROM timetable_entries WHERE id=$2) AND ce.dropped_at IS NULL RETURNING student_id`,[sessionId,item.id]);
      if(!roster.rowCount){await client.query('ROLLBACK');return error(response,409,'This class roster is empty. Confirm that students are enrolled in this department and that their enrollment year resolves to this semester, then start the class again.');}
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES ($1,$2,$3,'START_CLASS','class_session',$4,$5::jsonb,$6)`,[membership.organizationId,item.department_id,request.actor.user.id,sessionId,JSON.stringify({roomId,actualStart,actualEnd}),request.body.overrideReason?.trim()||null]);
      await client.query('COMMIT'); return response.status(201).json({sessionId,classNumber,state:'active',roomId,actualStart,actualEnd,captureMode,cameraId:assignedCameraId,cameraSourceType:selectedCamera?.sourceType||'browser',cameraName:selectedCamera?.name||'This device camera'});
    } catch(cause){
      await client.query('ROLLBACK');
      if(cause?.code==='23505'){
        if(cause.constraint==='class_sessions_one_active_teacher_idx')return error(response,409,'You already have an active class. Stop it before starting another class, or wait for its automatic timeout.');
        if(cause.constraint==='class_sessions_one_active_room_idx')return error(response,409,'This room is being used by another active class. Choose another room or wait for that class to end.');
        if(cause.constraint==='class_sessions_one_active_camera_idx')return error(response,409,'This camera is assigned to another active class. Use this device camera, choose another room, or wait for that class to end.');
        return error(response,409,'This class could not be started because another active session is using the same teaching resource. Refresh and try again.');
      }
      if(['22007','22008','23514'].includes(cause?.code))return error(response,400,'The class date or time is not valid. Choose an end time later than the start time.');
      return error(response,409,'We could not start this class. Refresh the page and try again. If the room is in use, choose another room or stop the active class first.');
    } finally{client.release();}
  });

  router.post('/teacher/sessions/:sessionId/end', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const client = await db.connect();
    try { await client.query('BEGIN');
      const ended = await closeClassSession(client,{sessionId:request.params.sessionId,organizationId:membership.organizationId,actorUserId:request.actor.user.id,teacherUserId:request.actor.user.id,automatic:false});
      if(!ended){await client.query('ROLLBACK');return error(response,409,'Only the teacher who started this active class can stop it.');}
      const roster=await client.query(`SELECT ar.student_id AS id,p.name,p.registration_number AS "registrationNumber",ar.status,ar.evidence_status AS "evidenceStatus",ar.first_seen_at AS "firstSeenAt",ar.best_similarity AS "bestSimilarity" FROM attendance_records ar JOIN people p ON p.id=ar.student_id WHERE ar.session_id=$1 ORDER BY p.name`,[request.params.sessionId]);
      const summary={total:roster.rowCount,present:roster.rows.filter((student)=>student.status==='present').length,absent:roster.rows.filter((student)=>student.status==='absent').length,unresolved:roster.rows.filter((student)=>student.status==='unresolved').length};
      await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'review',cameraReleased:true,summary,students:roster.rows});
    }catch{await client.query('ROLLBACK');return error(response,409,'Class could not be ended.');}finally{client.release();}
  });

  router.get('/teacher/sessions/:sessionId/attendance', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    try{const session=await db.query(`SELECT cs.state,cs.teacher_editable_until AS "teacherEditableUntil" FROM class_sessions cs JOIN course_offering_teachers cot ON cot.offering_id=cs.offering_id JOIN teachers t ON t.id=cot.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);if(session.rowCount!==1)return error(response,404,'Class session not found.');
      const roster=await db.query(`SELECT ar.student_id AS id,p.name,p.registration_number AS "registrationNumber",ar.status,ar.evidence_status AS "evidenceStatus",ar.first_seen_at AS "firstSeenAt",ar.best_similarity AS "bestSimilarity" FROM attendance_records ar JOIN people p ON p.id=ar.student_id WHERE ar.session_id=$1 ORDER BY p.name`,[request.params.sessionId]);return response.json({sessionId:request.params.sessionId,state:session.rows[0].state,teacherEditableUntil:session.rows[0].teacherEditableUntil,students:roster.rows});
    }catch{return error(response,503,'Attendance could not be loaded.');}
  });

  router.put('/teacher/sessions/:sessionId/attendance', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const records=Array.isArray(request.body?.records)?request.body.records:[];
    if(!records.length||records.some((x)=>!['present','absent','late','excused'].includes(x.status)))return error(response,400,'Valid attendance records are required.');
    const client=await db.connect();try{await client.query('BEGIN');
      const owned=await client.query(`SELECT cs.department_id,cs.state,cs.teacher_editable_until FROM class_sessions cs JOIN course_offering_teachers cot ON cot.offering_id=cs.offering_id JOIN teachers t ON t.id=cot.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND (cs.state='review' OR (cs.state='finalized' AND cs.teacher_editable_until>NOW())) FOR UPDATE OF cs`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);
      if(owned.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Your 48-hour attendance editing window has closed. Ask a department or organization administrator to make a correction.');}
      const plan=await planAttendanceReview(client,request.params.sessionId,records);
      if(plan.problem){await client.query('ROLLBACK');return attendanceProblem(response,plan.problem);}
      for(const item of plan.planned){const updated=await client.query(`UPDATE attendance_records SET status=$1,evidence_status=CASE WHEN evidence_status IN ('live_match','uncertain') THEN evidence_status ELSE 'manual' END,reviewed_by_user_id=$2,review_reason=$3,updated_at=NOW() WHERE session_id=$4 AND student_id=$5`,[item.status,request.actor.user.id,item.reason,request.params.sessionId,item.studentId]);if(updated.rowCount!==1)throw new Error('Student is outside this session.');}
      const reviewAudit=attendanceReviewAudit(plan.planned);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'REVIEW_ATTENDANCE','class_session',$4,$5::jsonb,$6::jsonb)`,[membership.organizationId,owned.rows[0].department_id,request.actor.user.id,request.params.sessionId,reviewAudit.before,reviewAudit.after]);
      await client.query('COMMIT');return response.json({updated:records.length});
    }catch{await client.query('ROLLBACK');return error(response,409,'Attendance review could not be saved.');}finally{client.release();}
  });

  router.post('/teacher/sessions/:sessionId/finalize', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    const records=Array.isArray(request.body?.records)?request.body.records:[];
    if(!records.length||records.some((x)=>!x.studentId||!['present','absent','late','excused'].includes(x.status)))return error(response,400,'Review every student before submitting attendance.');
    const client=await db.connect();try{await client.query('BEGIN');
      const locked=await client.query(`SELECT cs.id FROM class_sessions cs JOIN course_offering_teachers cot ON cot.offering_id=cs.offering_id JOIN teachers t ON t.id=cot.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND cs.state='review' FOR UPDATE OF cs`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);
      if(!locked.rowCount){await client.query('ROLLBACK');return error(response,409,'Attendance is not open for finalization.');}
      const roster=await client.query(`SELECT student_id FROM attendance_records WHERE session_id=$1 FOR UPDATE`,[request.params.sessionId]);
      const submittedIds=new Set(records.map((item)=>String(item.studentId)));
      if(roster.rowCount!==submittedIds.size||roster.rows.some((item)=>!submittedIds.has(String(item.student_id)))){await client.query('ROLLBACK');return error(response,409,'The submitted attendance must include every student in this class roster. Reload the review and try again.');}
      const plan=await planAttendanceReview(client,request.params.sessionId,records);
      if(plan.problem){await client.query('ROLLBACK');return attendanceProblem(response,plan.problem);}
      for(const item of plan.planned){await client.query(`UPDATE attendance_records SET status=$1,evidence_status=CASE WHEN evidence_status IN ('live_match','uncertain') THEN evidence_status ELSE 'manual' END,reviewed_by_user_id=$2,review_reason=$3,updated_at=NOW() WHERE session_id=$4 AND student_id=$5`,[item.status,request.actor.user.id,item.reason,request.params.sessionId,item.studentId]);}
      const unresolved=await client.query(`SELECT COUNT(*)::int count FROM attendance_records ar JOIN class_sessions cs ON cs.id=ar.session_id WHERE cs.id=$1 AND cs.organization_id=$2 AND cs.state='review' AND ar.status='unresolved'`,[request.params.sessionId,membership.organizationId]);
      if(unresolved.rows[0]?.count!==0){await client.query('ROLLBACK');return error(response,409,'Resolve every student before finalizing attendance.');}
      const done=await client.query(`UPDATE class_sessions cs SET state='finalized',finalized_by_user_id=$1,finalized_at=NOW(),submitted_at=NOW(),teacher_editable_until=NOW()+INTERVAL '48 hours' WHERE cs.id=$2 AND cs.organization_id=$3 AND cs.state='review' AND EXISTS(SELECT 1 FROM course_offering_teachers cot JOIN teachers t ON t.id=cot.teacher_id WHERE cot.offering_id=cs.offering_id AND t.user_id=$1) RETURNING cs.department_id,cs.teacher_editable_until`,[request.actor.user.id,request.params.sessionId,membership.organizationId]);
      if(done.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Attendance is not ready to finalize.');}
      const finalizeAudit=attendanceReviewAudit(plan.planned);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'FINALIZE_ATTENDANCE','class_session',$4,$5::jsonb,$6::jsonb)`,[membership.organizationId,done.rows[0].department_id,request.actor.user.id,request.params.sessionId,finalizeAudit.before,finalizeAudit.after]);await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'finalized',teacherEditableUntil:done.rows[0].teacher_editable_until});
    }catch{await client.query('ROLLBACK');return error(response,409,'Attendance could not be finalized.');}finally{client.release();}
  });

  router.patch('/academic/courses/:courseId/activation', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const active = request.body?.active === true;
    const semesterId = active ? request.body?.semesterId : null;
    if (active && !semesterId) return error(response, 400, 'Select an active semester for this course.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const course = await client.query(`SELECT id,department_id,code,title,active_semester_id FROM courses WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.courseId,scope.membership.organizationId,scope.departmentIds]);
      if (course.rowCount !== 1) { await client.query('ROLLBACK'); return error(response,404,'Course not found in your academic scope.'); }
      if (active) {
        const semester = await client.query(`SELECT id FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND department_id=$3 AND is_active AND archived_at IS NULL`, [semesterId,scope.membership.organizationId,course.rows[0].department_id]);
        if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response,400,'Select an active semester from the course department.'); }
      }
      await client.query('UPDATE courses SET active_semester_id=$1 WHERE id=$2', [semesterId,request.params.courseId]);
      let teachersUnassigned = 0;
      if (!active) {
        await client.query(`UPDATE teacher_course_assignments SET archived_at=NOW() WHERE organization_id=$1 AND course_id=$2 AND archived_at IS NULL`, [scope.membership.organizationId,request.params.courseId]);
        await client.query(`UPDATE course_section_assignments SET archived_at=NOW() WHERE organization_id=$1 AND course_id=$2 AND archived_at IS NULL`, [scope.membership.organizationId,request.params.courseId]);
        const qualifications = await client.query(`DELETE FROM teacher_course_qualifications qualification USING teachers teacher WHERE qualification.teacher_id=teacher.id AND qualification.course_id=$1 AND teacher.organization_id=$2`, [request.params.courseId,scope.membership.organizationId]);
        teachersUnassigned = qualifications.rowCount;
      }
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES($1,$2,$3,'SET_COURSE_ACTIVE_SEMESTER','course',$4,$5::jsonb,$6::jsonb)`, [scope.membership.organizationId,course.rows[0].department_id,request.actor.user.id,request.params.courseId,JSON.stringify({activeSemesterId:course.rows[0].active_semester_id}),JSON.stringify({activeSemesterId:semesterId,teachersUnassigned})]);
      await client.query('COMMIT');
      return response.json({ courseId: request.params.courseId, active, activeSemesterId: semesterId, teachersUnassigned });
    } catch { await client.query('ROLLBACK'); return error(response,409,'Course activation could not be updated.'); }
    finally { client.release(); }
  });

  router.post('/teacher/sessions/:sessionId/reject', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    const reason=request.body?.reason?.trim();
    if(!reason||reason.length<5||reason.length>2000)return error(response,400,'Explain why the generated attendance is being rejected using 5 to 2,000 characters.');
    const client=await db.connect();try{await client.query('BEGIN');
      const rejected=await client.query(`UPDATE class_sessions cs SET state='rejected',rejected_by_user_id=$1,rejected_at=NOW(),rejection_reason=$2
        WHERE cs.id=$3 AND cs.organization_id=$4 AND cs.state='review' AND EXISTS(
          SELECT 1 FROM course_offering_teachers cot JOIN teachers t ON t.id=cot.teacher_id
          WHERE cot.offering_id=cs.offering_id AND t.user_id=$1)
        RETURNING cs.department_id`,[request.actor.user.id,reason,request.params.sessionId,membership.organizationId]);
      if(rejected.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Only generated attendance awaiting your review can be rejected.');}
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason)
        VALUES($1,$2,$3,'REJECT_ATTENDANCE','class_session',$4,$5::jsonb,$6::jsonb,$7)`,[membership.organizationId,rejected.rows[0].department_id,request.actor.user.id,request.params.sessionId,JSON.stringify({state:'review'}),JSON.stringify({state:'rejected'}),reason]);
      await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'rejected'});
    }catch(cause){await client.query('ROLLBACK');if(['23514','22001'].includes(cause?.code))return error(response,400,'Enter a valid rejection reason.');return error(response,409,'Attendance could not be rejected. Refresh the review and try again.');}finally{client.release();}
  });

  router.delete('/teacher/sessions/:sessionId/attendance', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    const reason=request.body?.reason?.trim();
    if(!reason||reason.length<5||reason.length>2000)return error(response,400,'Explain why this submitted attendance must be deleted using 5 to 2,000 characters.');
    const client=await db.connect();try{await client.query('BEGIN');
      const removed=await client.query(`UPDATE class_sessions cs SET state='deleted',deleted_by_user_id=$1,deleted_at=NOW(),deletion_reason=$2
        WHERE cs.id=$3 AND cs.organization_id=$4 AND cs.state='finalized' AND cs.teacher_editable_until>NOW() AND EXISTS(
          SELECT 1 FROM course_offering_teachers cot JOIN teachers t ON t.id=cot.teacher_id
          WHERE cot.offering_id=cs.offering_id AND t.user_id=$1)
        RETURNING cs.department_id,cs.submitted_at,cs.teacher_editable_until`,[request.actor.user.id,reason,request.params.sessionId,membership.organizationId]);
      if(removed.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Only your submitted attendance can be deleted, and only during its 48-hour editing window.');}
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason)
        VALUES($1,$2,$3,'DELETE_ATTENDANCE_SESSION','class_session',$4,$5::jsonb,$6::jsonb,$7)`,[membership.organizationId,removed.rows[0].department_id,request.actor.user.id,request.params.sessionId,JSON.stringify({state:'finalized',submittedAt:removed.rows[0].submitted_at,teacherEditableUntil:removed.rows[0].teacher_editable_until}),JSON.stringify({state:'deleted'}),reason]);
      await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'deleted'});
    }catch(cause){await client.query('ROLLBACK');if(['23514','22001'].includes(cause?.code))return error(response,400,'Enter a valid deletion reason.');return error(response,409,'Attendance could not be deleted. Refresh the class history and try again.');}finally{client.release();}
  });

  router.post('/teacher/correction-requests', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||(!membership.attendanceEnabled&&!membership.assessmentsEnabled))return error(response,403,'Academic correction requests are not available.');
    const {kind,sessionId,offeringId,studentId,componentCode}=request.body||{};
    // FR-ATTEND-CORRECT-021 (SQA D7): each kind needs its own module.
    if(kind==='attendance'&&!membership.attendanceEnabled)return error(response,403,'The attendance module is not active for this organization.');
    if(kind==='mark'&&!membership.assessmentsEnabled)return error(response,403,'The assessments module is not active for this organization.');
    const reason=request.body?.reason?.trim(); const proposedValue=request.body?.proposedValue;
    if(!['attendance','mark'].includes(kind)||!studentId||!reason||reason.length<5||reason.length>MAX_ATTENDANCE_REASON_LENGTH)return error(response,400,`Choose a valid correction and provide a reason of 5 to ${MAX_ATTENDANCE_REASON_LENGTH} characters.`);
    const client=await db.connect();try{await client.query('BEGIN');let row;let previousValue;let normalized;let targetKey;
      if(kind==='attendance'){
        if(!['present','absent','late','excused'].includes(proposedValue))throw Object.assign(new Error('Choose a valid attendance status.'),{status:400});
        row=await client.query(`SELECT cs.department_id,ar.status FROM class_sessions cs JOIN course_offering_teachers cot ON cot.offering_id=cs.offering_id JOIN teachers t ON t.id=cot.teacher_id JOIN attendance_records ar ON ar.session_id=cs.id AND ar.student_id=$4 WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND cs.state='finalized' AND cs.teacher_editable_until<=NOW() FOR UPDATE OF cs,ar`,[sessionId,membership.organizationId,request.actor.user.id,studentId]);
        if(row.rowCount!==1)throw Object.assign(new Error('Attendance is still editable, is outside your class, or was not found.'),{status:409});
        previousValue=row.rows[0].status;normalized=proposedValue;targetKey=`attendance:${sessionId}:${studentId}`;
      }else{
        const score=Number(proposedValue);if(!componentCode||!Number.isFinite(score))throw Object.assign(new Error('Enter a valid proposed mark.'),{status:400});
        row=await client.query(`SELECT co.department_id,COALESCE(custom.delivery_type,c.delivery_type) delivery_type FROM course_offerings co JOIN course_offering_teachers cot ON cot.offering_id=co.id JOIN teachers t ON t.id=cot.teacher_id JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id JOIN course_enrollments ce ON ce.offering_id=co.id AND ce.student_id=$4 AND ce.dropped_at IS NULL JOIN gradebook_submissions gs ON gs.offering_id=co.id AND gs.editable_until<=NOW() WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL`,[offeringId,membership.organizationId,request.actor.user.id,studentId]);
        if(row.rowCount!==1)throw Object.assign(new Error('Marks are still editable, or this student is outside your assigned course.'),{status:409});
        const lecture={quiz1:2.5,quiz2:2.5,quiz3:2.5,quiz4:2.5,assignment1:3,assignment2:3,assignment3:3,assignment4:3,mid:25,final:50};const lab={...Object.fromEntries(Array.from({length:16},(_,i)=>[`task${String(i+1).padStart(2,'0')}`,1.5625])),lab_paper:25,viva:50};const maximum=(row.rows[0].delivery_type==='lab'?lab:lecture)[componentCode];
        if(!maximum||score<0||score>maximum)throw Object.assign(new Error('The proposed mark is outside the allowed maximum.'),{status:400});
        const table=row.rows[0].delivery_type==='lab'?'lab_scores':'assessment_scores';const old=await client.query(`SELECT score::float score FROM ${table} WHERE offering_id=$1 AND student_id=$2 AND component_code=$3`,[offeringId,studentId,componentCode]);if(!old.rowCount)throw Object.assign(new Error('No submitted mark exists for this assessment item. Enter marks during the normal gradebook workflow first.'),{status:409});previousValue=old.rows[0].score;normalized=score;targetKey=`mark:${offeringId}:${studentId}:${componentCode}`;
      }
      if(previousValue===normalized){throw Object.assign(new Error('The proposed value is the same as the current value.'),{status:400});}
      const id=randomUUID();await client.query(`INSERT INTO academic_correction_requests(id,organization_id,department_id,requested_by_user_id,kind,target_key,session_id,offering_id,student_id,component_code,previous_value,proposed_value,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13)`,[id,membership.organizationId,row.rows[0].department_id,request.actor.user.id,kind,targetKey,kind==='attendance'?sessionId:null,kind==='mark'?offeringId:null,studentId,kind==='mark'?componentCode:null,JSON.stringify(previousValue),JSON.stringify(normalized),reason]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'REQUEST_ACADEMIC_CORRECTION','academic_correction_request',$4,$5::jsonb,$6::jsonb,$7)`,[membership.organizationId,row.rows[0].department_id,request.actor.user.id,id,JSON.stringify({value:previousValue}),JSON.stringify({value:normalized,kind}),reason]);
      await client.query('COMMIT');return response.status(201).json({id,status:'pending'});
    }catch(cause){await client.query('ROLLBACK');if(cause?.code==='23505')return error(response,409,'A correction request for this student and field is already pending review.');return error(response,cause?.status||409,cause?.message||'The correction request could not be created.');}finally{client.release();}
  });

  router.get('/academic/correction-requests', async (request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');
    try{const rows=await db.query(`SELECT request.id,request.kind,request.status,request.previous_value AS "previousValue",request.proposed_value AS "proposedValue",request.reason,request.component_code AS "componentCode",request.created_at AS "createdAt",student.name AS "studentName",student.registration_number AS "registrationNumber",teacher.name AS "teacherName",COALESCE(custom.code,course.code) AS "courseCode" FROM academic_correction_requests request JOIN people student ON student.id=request.student_id JOIN "user" teacher ON teacher.id=request.requested_by_user_id LEFT JOIN class_sessions session ON session.id=request.session_id LEFT JOIN course_offerings offering ON offering.id=COALESCE(request.offering_id,session.offering_id) LEFT JOIN courses course ON course.id=offering.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=course.id AND custom.department_id=offering.department_id WHERE request.organization_id=$1 AND ($2::uuid[] IS NULL OR request.department_id=ANY($2)) ORDER BY CASE request.status WHEN 'pending' THEN 0 ELSE 1 END,request.created_at DESC LIMIT 200`,[scope.membership.organizationId,scope.departmentIds]);return response.json({requests:rows.rows});}catch{return error(response,503,'Correction requests could not be loaded.');}
  });

  router.post('/academic/correction-requests/:requestId/review', async (request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');const decision=request.body?.decision;const reviewReason=request.body?.reason?.trim();if(!['approved','rejected'].includes(decision)||!reviewReason||reviewReason.length>MAX_ATTENDANCE_REASON_LENGTH)return error(response,400,`Choose approve or reject and provide a review reason of up to ${MAX_ATTENDANCE_REASON_LENGTH} characters.`);
    const client=await db.connect();try{await client.query('BEGIN');const found=await client.query(`SELECT * FROM academic_correction_requests WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND status='pending' FOR UPDATE`,[request.params.requestId,scope.membership.organizationId,scope.departmentIds]);if(found.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'This request was already reviewed or is outside your scope.');}const item=found.rows[0];
      if(item.kind==='attendance'&&!scope.membership.attendanceEnabled){await client.query('ROLLBACK');return error(response,403,'The attendance module is not active for this organization.');}
      let attendanceBefore=null;
      if(decision==='approved'){
        if(item.kind==='attendance'){
          const previous=await client.query(`SELECT status,evidence_status FROM attendance_records WHERE session_id=$1 AND student_id=$2 FOR UPDATE`,[item.session_id,item.student_id]);
          attendanceBefore=previous.rows[0]?{status:previous.rows[0].status,evidenceStatus:previous.rows[0].evidence_status}:null;
          // SQA D6: the request was raised against previous_value; a later correction wins.
          if(previous.rows[0]?.status!==item.previous_value){await client.query('ROLLBACK');return error(response,409,'This attendance record changed after the request was made. Reject this request and ask the teacher to raise a new one if it is still needed.');}
          // Keep the camera evidence; the correction lives in status, reviewer, reason and the audit.
          await client.query(`UPDATE attendance_records SET status=$1,reviewed_by_user_id=$2,review_reason=$3,updated_at=NOW() WHERE session_id=$4 AND student_id=$5`,[item.proposed_value,request.actor.user.id,reviewReason,item.session_id,item.student_id]);
        }
        else{const type=await client.query(`SELECT COALESCE(custom.delivery_type,c.delivery_type) delivery_type FROM course_offerings co JOIN courses c ON c.id=co.course_id LEFT JOIN department_course_customizations custom ON custom.course_id=c.id AND custom.department_id=co.department_id WHERE co.id=$1`,[item.offering_id]);const table=type.rows[0]?.delivery_type==='lab'?'lab_scores':'assessment_scores';const current=await client.query(`SELECT score::float score FROM ${table} WHERE offering_id=$1 AND student_id=$2 AND component_code=$3 FOR UPDATE`,[item.offering_id,item.student_id,item.component_code]);if(!current.rowCount||Number(current.rows[0].score)!==Number(item.previous_value)){await client.query('ROLLBACK');return error(response,409,'This mark changed after the request was made. Reject this request and ask the teacher to raise a new one if it is still needed.');}await client.query(`UPDATE ${table} SET score=$1,updated_by_user_id=$2,updated_at=NOW() WHERE offering_id=$3 AND student_id=$4 AND component_code=$5`,[Number(item.proposed_value),request.actor.user.id,item.offering_id,item.student_id,item.component_code]);}
      }
      await client.query(`UPDATE academic_correction_requests SET status=$1,reviewed_by_user_id=$2,review_reason=$3,reviewed_at=NOW() WHERE id=$4`,[decision,request.actor.user.id,reviewReason,item.id]);await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'ACADEMIC_CORRECTION_REVIEWED',$3,'academic_correction_request',$4)`,[scope.membership.organizationId,item.requested_by_user_id,`Your ${item.kind} correction request was ${decision}. ${reviewReason}`,item.id]);await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'REVIEW_ACADEMIC_CORRECTION','academic_correction_request',$4,$5::jsonb,$6::jsonb,$7)`,[scope.membership.organizationId,item.department_id,request.actor.user.id,item.id,JSON.stringify(attendanceBefore?{status:'pending',attendance:attendanceBefore}:{status:'pending'}),JSON.stringify({status:decision,applied:decision==='approved'}),reviewReason]);await client.query('COMMIT');return response.json({id:item.id,status:decision,applied:decision==='approved'});
    }catch{await client.query('ROLLBACK');return error(response,409,'The correction request could not be reviewed.');}finally{client.release();}
  });

  router.get('/cameras', async (request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    try{const result=await db.query(`SELECT c.id,c.name,c.location,c.purpose,c.source_type AS "sourceType",c.department_id AS "departmentId",d.name AS "departmentName",c.room_id AS "roomId",r.name AS "roomName",c.sdk_provider AS "sdkProvider",c.device_identifier AS "deviceIdentifier",c.processing_profile AS "processingProfile",c.adapter_state AS "adapterState",c.enabled,c.last_tested_at AS "lastTestedAt",c.last_test_status AS "lastTestStatus",(c.connection_secret IS NOT NULL) AS "credentialsConfigured",c.created_at AS "createdAt" FROM cameras c LEFT JOIN departments d ON d.id=c.department_id LEFT JOIN rooms r ON r.id=c.room_id WHERE c.organization_id=$1 AND ($2::uuid[] IS NULL OR c.department_id=ANY($2)) AND c.archived_at IS NULL ORDER BY c.name`,[scope.membership.organizationId,scope.departmentIds]);const options=await db.query(`SELECT (SELECT COALESCE(json_agg(d ORDER BY d.name),'[]') FROM (SELECT id,name,code FROM departments WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR id=ANY($2)) AND archived_at IS NULL)d) departments,(SELECT COALESCE(json_agg(r ORDER BY r.name),'[]') FROM (SELECT id,name,code,department_id AS "departmentId" FROM rooms WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR department_id=ANY($2)) AND archived_at IS NULL)r) rooms`,[scope.membership.organizationId,scope.departmentIds]);return response.json({cameras:result.rows,departments:options.rows[0].departments,rooms:options.rows[0].rooms,canManageOrganization:scope.departmentIds===null});}catch(err){console.error('CAMERAS API ERROR:', err); return error(response,503,'Cameras could not be loaded.');}
  });

  router.post('/cameras', async (request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    const validation=validateCameraInput(request.body);if(validation)return error(response,400,validation);
    const {membership,departmentIds}=scope;const departmentId=request.body.departmentId||null;
    if(request.body.purpose==='attendance'&&!membership.attendanceEnabled)return error(response,403,'Attendance Beta is not active for this organization.');
    if(request.body.purpose!=='attendance'&&!membership.securityEnabled)return error(response,403,'Security camera access is not active for this organization.');
    if(departmentIds&&(!departmentId||!departmentIds.includes(departmentId)))return error(response,403,'You may configure cameras only in your assigned department.');
    if(departmentIds&&request.body.purpose!=='attendance'&&request.body.purpose!=='interior')return error(response,403,'Department cameras may be classroom attendance or department interior cameras.');
    const client=await db.connect();try{await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`camera-quota:${membership.organizationId}`]);
      const moduleKey=request.body.purpose==='attendance'?'attendance_beta':'security';
      const quota=await client.query(`SELECT (limits->>'maxCameras')::integer value FROM organization_entitlements WHERE organization_id=$1 AND module_key=$2 AND status='active' AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW())`,[membership.organizationId,moduleKey]);
      if(quota.rows[0]?.value){const count=await client.query(`SELECT COUNT(*)::integer value FROM cameras WHERE organization_id=$1 AND purpose ${request.body.purpose==='attendance'?"='attendance'":"<>'attendance'"} AND archived_at IS NULL`,[membership.organizationId]);if(count.rows[0].value>=quota.rows[0].value){await client.query('ROLLBACK');return error(response,409,'The active subscription camera limit has been reached.');}}
      if(departmentId){const department=await client.query(`SELECT id FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`,[departmentId,membership.organizationId]);if(department.rowCount!==1)throw new Error('Invalid department.');}
      if(request.body.purpose==='attendance'){const room=await client.query(`SELECT id FROM rooms WHERE id=$1 AND department_id=$2 AND organization_id=$3 AND archived_at IS NULL`,[request.body.roomId,departmentId,membership.organizationId]);if(room.rowCount!==1)throw new Error('Room is outside the selected department.');}
      const id=randomUUID();const secret=request.body.sourceType!=='browser'?encryptCameraSecret({url:request.body.connectionUrl||'',username:request.body.username||'',password:request.body.password||'',provider:request.body.sdkProvider||'',deviceIdentifier:request.body.deviceIdentifier||''}):null;
      const processingProfile=cameraProcessingProfile(request.body.purpose);const adapterState=cameraAdapterState(request.body.sourceType);
      await client.query(`INSERT INTO cameras (id,organization_id,department_id,name,location,purpose,source_type,connection_secret,room_id,enabled,configured_by_user_id,sdk_provider,device_identifier,processing_profile,adapter_state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[id,membership.organizationId,departmentId,request.body.name.trim(),request.body.location.trim(),request.body.purpose,request.body.sourceType,secret,request.body.purpose==='attendance'?request.body.roomId:null,request.body.enabled!==false,request.actor.user.id,request.body.sourceType==='sdk'?request.body.sdkProvider.trim():null,request.body.sourceType==='sdk'?request.body.deviceIdentifier.trim():null,processingProfile,adapterState]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'CREATE_CAMERA','camera',$4,$5::jsonb)`,[membership.organizationId,departmentId,request.actor.user.id,id,JSON.stringify({name:request.body.name.trim(),location:request.body.location.trim(),purpose:request.body.purpose,sourceType:request.body.sourceType,roomId:request.body.roomId||null,enabled:request.body.enabled!==false})]);
      await notifyDepartmentCameraChange(client, scope, departmentId, id, `Organization administration registered department camera “${request.body.name.trim()}” (${request.body.purpose}).`);
      await client.query('COMMIT');return response.status(201).json({camera:{id,name:request.body.name.trim(),purpose:request.body.purpose,enabled:request.body.enabled!==false}});
    }catch(cause){await client.query('ROLLBACK');if(cause?.code==='23505')return error(response,409,'This classroom already has an enabled attendance camera. Disable or archive it before assigning another.');return error(response,409,cause?.message==='Room is outside the selected department.'?cause.message:'Camera could not be created. Check its name, room assignment, and configuration.');}finally{client.release();}
  });

  router.put('/cameras/:cameraId/state',async(request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    if(typeof request.body?.enabled!=='boolean')return error(response,400,'Enabled must be true or false.');
    const client=await db.connect();try{await client.query('BEGIN');
      const result=await client.query(`UPDATE cameras SET enabled=$1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND ($4::uuid[] IS NULL OR department_id=ANY($4)) AND archived_at IS NULL RETURNING id,department_id,name`,[request.body.enabled,request.params.cameraId,scope.membership.organizationId,scope.departmentIds]);if(result.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Camera not found in your scope.');}
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'SET_CAMERA_STATE','camera',$4,$5::jsonb)`,[scope.membership.organizationId,result.rows[0].department_id,request.actor.user.id,request.params.cameraId,JSON.stringify({enabled:request.body.enabled})]);
      await notifyDepartmentCameraChange(client,scope,result.rows[0].department_id,request.params.cameraId,`Organization administration ${request.body.enabled?'started':'stopped'} department camera “${result.rows[0].name}”.`);
      await client.query('COMMIT');return response.json({id:request.params.cameraId,enabled:request.body.enabled});
    }catch{await client.query('ROLLBACK');return error(response,409,'Camera state could not be changed.');}finally{client.release();}
  });

  router.delete('/cameras/:cameraId',async(request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    const client=await db.connect();try{await client.query('BEGIN');
      const result=await client.query(`UPDATE cameras SET archived_at=NOW(),enabled=false,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL RETURNING id,department_id,name`,[request.params.cameraId,scope.membership.organizationId,scope.departmentIds]);if(result.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Camera not found in your scope.');}
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES ($1,$2,$3,'ARCHIVE_CAMERA','camera',$4)`,[scope.membership.organizationId,result.rows[0].department_id,request.actor.user.id,request.params.cameraId]);
      await notifyDepartmentCameraChange(client,scope,result.rows[0].department_id,request.params.cameraId,`Organization administration removed department camera “${result.rows[0].name}”.`);
      await client.query('COMMIT');return response.json({archived:true,id:request.params.cameraId});
    }catch{await client.query('ROLLBACK');return error(response,409,'Camera could not be removed.');}finally{client.release();}
  });

  return router;
}
