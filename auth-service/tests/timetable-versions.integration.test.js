// FR-TIMETABLE-VERSION-001 on real PostgreSQL (PGlite + all migrations):
// every apply records a version, history is scoped, and restore re-applies a
// version through the same validation, atomically.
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
const { createManagementRouter, TIMETABLE_VERSIONS_KEPT } = await import('../src/management.js');

async function harness() {
  const { query, client } = await attendanceDatabase();
  const ids = await seedAttendance(query, { students: 1 });
  ids.otherDepartment = randomUUID();
  await query(`UPDATE academic_semesters SET is_active=true WHERE id=$1`, [ids.semester]);
  await query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2)`, [ids.teacher, ids.course]);
  await query(`INSERT INTO "user"(id,name) VALUES('admin-user','Org Admin'),('dept-user','Other Dept Admin')`);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,$2,'O','Other')`, [ids.otherDepartment, ids.org]);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-admin','admin-user',$1,'org_admin'),('m-dept','dept-user',$1,'department_admin')`, [ids.org]);
  await query(`INSERT INTO department_admin_assignments(department_id,member_id) VALUES($1,'m-dept')`, [ids.otherDepartment]);
  await query(`INSERT INTO organization_entitlements(organization_id,module_key,status,starts_at,changed_by_user_id) VALUES($1,'attendance_beta','active',NOW()-interval '1 day','admin-user')`, [ids.org]);
  const saved = { query: db.query, connect: db.connect, getSession: auth.api.getSession };
  db.query = query; db.connect = async () => client;
  let currentUser = 'admin-user';
  auth.api.getSession = async () => ({ user: { id: currentUser, role: 'user' } });
  const app = express(); app.use(express.json({ limit: '5mb' })); app.use(createManagementRouter());
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, user = 'admin-user') => {
    currentUser = user;
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  const session = (extra = {}) => ({
    courseId: ids.course, semesterId: ids.semester, departmentId: ids.department, teacherId: ids.teacher,
    teacherIds: [ids.teacher], roomId: ids.room, sectionIds: [], dayOfWeek: 1, startTime: '09:00', endTime: '10:30', ...extra,
  });
  const live = async () => (await query(`SELECT room_id::text,day_of_week,start_time::text,version_id::text FROM timetable_entries
    WHERE organization_id=$1 AND archived_at IS NULL ORDER BY day_of_week`, [ids.org])).rows;
  const close = async () => {
    server.close(); db.query = saved.query; db.connect = saved.connect; auth.api.getSession = saved.getSession;
  };
  return { query, ids, call, session, live, close };
}

test('apply records versions; restore brings an earlier version back as a new version', async () => {
  const h = await harness();
  try {
    const first = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session()] });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    assert.equal(first.data.entriesReplaced, 1, 'the seeded pre-versioning entry is archived');
    const second = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ roomId: h.ids.otherRoom, dayOfWeek: 2 })] });
    assert.equal(second.status, 201, JSON.stringify(second.data));
    assert.deepEqual((await h.live()).map((row) => [row.room_id, row.day_of_week, row.version_id]), [[h.ids.otherRoom, 2, second.data.versionId]]);

    const history = await h.call('/academic/timetable/versions');
    assert.equal(history.status, 200);
    assert.deepEqual(history.data.versions.map((v) => [v.id, v.source, v.entryCount, v.liveEntries]),
      [[second.data.versionId, 'generated', 1, 1], [first.data.versionId, 'generated', 1, 0]]);
    assert.equal(history.data.versions[0].createdBy, 'Org Admin');
    assert.deepEqual(history.data.versions[0].departmentIds, [h.ids.department]);

    const restored = await h.call(`/academic/timetable/versions/${first.data.versionId}/restore`, 'POST');
    assert.equal(restored.status, 201, JSON.stringify(restored.data));
    assert.equal(restored.data.restoredFrom, first.data.versionId);
    assert.equal(restored.data.entriesReplaced, 1);
    assert.deepEqual((await h.live()).map((row) => [row.room_id, row.day_of_week, row.start_time.slice(0, 5)]), [[h.ids.room, 1, '09:00']]);

    const after = await h.call('/academic/timetable/versions');
    assert.deepEqual(after.data.versions.slice(0, 2).map((v) => [v.source, v.restoredFrom, v.liveEntries]),
      [['restored', first.data.versionId, 1], ['generated', null, 0]]);
    const audit = await h.query(`SELECT COUNT(*)::int n FROM tenant_audit_events WHERE action='RESTORE_TIMETABLE_VERSION'`);
    assert.equal(audit.rows[0].n, 1);
  } finally { await h.close(); }
});

test('history and restore are scoped to the administrator departments', async () => {
  const h = await harness();
  try {
    const applied = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session()] });
    assert.equal(applied.status, 201);
    const foreign = await h.call('/academic/timetable/versions', 'GET', undefined, 'dept-user');
    assert.equal(foreign.status, 200);
    assert.deepEqual(foreign.data.versions, []);
    const restore = await h.call(`/academic/timetable/versions/${applied.data.versionId}/restore`, 'POST', undefined, 'dept-user');
    assert.equal(restore.status, 404);
    const unknown = await h.call(`/academic/timetable/versions/${randomUUID()}/restore`, 'POST');
    assert.equal(unknown.status, 404);
    const malformed = await h.call('/academic/timetable/versions/not-a-uuid/restore', 'POST');
    assert.equal(malformed.status, 404);
    const teacher = await h.call('/academic/timetable/versions', 'GET', undefined, 'teacher-user');
    assert.equal(teacher.status, 403);
  } finally { await h.close(); }
});

test('a version that no longer matches current data is refused and nothing changes', async () => {
  const h = await harness();
  try {
    const old = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ roomId: h.ids.otherRoom })] });
    const current = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 3 })] });
    assert.equal(current.status, 201);
    await h.query(`UPDATE rooms SET archived_at=NOW() WHERE id=$1`, [h.ids.otherRoom]);
    const before = await h.live();
    const versionsBefore = (await h.call('/academic/timetable/versions')).data.versions.length;
    const stale = await h.call(`/academic/timetable/versions/${old.data.versionId}/restore`, 'POST');
    assert.equal(stale.status, 409);
    assert.match(stale.data.error.message, /no longer matches the current courses, teachers, rooms/);
    assert.deepEqual(await h.live(), before, 'the live timetable is untouched');
    assert.equal((await h.call('/academic/timetable/versions')).data.versions.length, versionsBefore, 'no version is recorded');
  } finally { await h.close(); }
});

test('restore refuses while a class is running in an affected department', async () => {
  const h = await harness();
  try {
    const old = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 4 })] });
    await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 5 })] });
    await insertActiveSession(h.query, h.ids);
    const refused = await h.call(`/academic/timetable/versions/${old.data.versionId}/restore`, 'POST');
    assert.equal(refused.status, 409);
    assert.match(refused.data.error.message, /Stop active classes/);
  } finally { await h.close(); }
});

test(`only the newest ${TIMETABLE_VERSIONS_KEPT} versions are kept, never a live one`, async () => {
  const h = await harness();
  try {
    const superseded = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session()] });
    await h.query(`UPDATE timetable_versions SET created_at=NOW()-interval '100 days' WHERE id=$1`, [superseded.data.versionId]);
    const filler = [];
    for (let index = 0; index < TIMETABLE_VERSIONS_KEPT + 5; index += 1) {
      filler.push(randomUUID());
      await h.query(`INSERT INTO timetable_versions(id,organization_id,department_ids,source,created_by,created_at,entry_count,sessions)
        VALUES($1,$2,$3::uuid[],'generated','admin-user',NOW()-make_interval(days => $4),0,'[]')`,
      [filler[index], h.ids.org, [h.ids.otherDepartment], 1 + index]);
    }
    // The oldest filler is still live in another department.
    const oldestLive = filler[filler.length - 1];
    await h.query(`INSERT INTO timetable_entries(id,organization_id,department_id,offering_id,room_id,day_of_week,start_time,end_time,effective_from,version_id)
      VALUES($1,$2,$3,$4,$5,6,'08:00','09:00','2026-01-01',$6)`, [randomUUID(), h.ids.org, h.ids.otherDepartment, h.ids.offering, h.ids.room, oldestLive]);
    const applied = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 2 })] });
    assert.equal(applied.status, 201, JSON.stringify(applied.data));
    const remaining = new Set((await h.query(`SELECT id::text FROM timetable_versions WHERE organization_id=$1`, [h.ids.org])).rows.map((row) => row.id));
    assert.equal(remaining.size, TIMETABLE_VERSIONS_KEPT + 1, 'the newest 50 plus the older live one');
    assert.ok(remaining.has(oldestLive), 'a live version is never pruned');
    assert.ok(remaining.has(applied.data.versionId));
    assert.ok(!remaining.has(superseded.data.versionId), 'an old superseded version is pruned');
  } finally { await h.close(); }
});

// FR-TIMETABLE-NOTIFY-001: applying notifies exactly the teachers whose own classes changed.
test('apply notifies only teachers whose classes changed, and a failed apply notifies nobody', async () => {
  const h = await harness();
  const notices = async (user) => (await h.query(`SELECT kind,message,target_type,target_id FROM user_notifications WHERE recipient_user_id=$1 AND kind='TIMETABLE_UPDATED' ORDER BY id`, [user])).rows;
  try {
    const first = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 2 })] });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    // The seeded entry had a co-teacher; the new one does not, so both are told.
    assert.equal(first.data.teachersNotified, 2);
    assert.match((await notices('co-teacher-user'))[0].message, /has no classes for you/);
    const [notice] = await notices('teacher-user');
    assert.equal(notice.target_type, 'timetable_version');
    assert.equal(notice.target_id, first.data.versionId);
    assert.match(notice.message, /You now teach 1 class a week/);

    const same = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 2 })] });
    assert.equal(same.data.teachersNotified, 0, 'an identical timetable notifies nobody');
    assert.equal((await notices('teacher-user')).length, 1);

    await h.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [h.ids.coTeacher, h.ids.course]);
    const shared = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 2, teacherIds: [h.ids.teacher, h.ids.coTeacher] })] });
    assert.equal(shared.status, 201, JSON.stringify(shared.data));
    assert.equal(shared.data.teachersNotified, 1, 'only the newly added co-teacher is notified');
    assert.equal((await notices('co-teacher-user')).length, 2);

    await insertActiveSession(h.query, h.ids);
    const refused = await h.call('/academic/timetable/apply', 'POST', { sessions: [h.session({ dayOfWeek: 3 })] });
    assert.equal(refused.status, 409);
    assert.equal((await notices('teacher-user')).length, 1, 'a rolled-back apply sends nothing');
  } finally { await h.close(); }
});
