// End-to-end start/stop routes on real PostgreSQL (PGlite + all migrations).
// Better Auth's session lookup is the only stub; authorization, SQL,
// constraints and transactions are the production code paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance, insertActiveSession } from './helpers/attendance-db.js';

process.env.DATABASE_URL ||= 'postgresql://unused:unused@127.0.0.1:1/unused';
process.env.BETTER_AUTH_SECRET ||= 'test-secret-test-secret-test-secret-0123';
process.env.BETTER_AUTH_URL ||= 'http://127.0.0.1:3001';
process.env.ATTENDANCE_TEST_MODE = 'true'; // bypasses weekday/hours only; conflicts stay enforced

const { db } = await import('../src/db.js');
const { auth } = await import('../src/auth.js');
const { createManagementRouter } = await import('../src/management.js');

// Naive local wall-clock time in the organization's default timezone (UTC+5).
const karachi = (offsetMinutes) => new Date(Date.now() + 5 * 3600_000 + offsetMinutes * 60_000).toISOString().slice(0, 19);
const karachiWeekday = () => { const day = new Date(Date.now() + 5 * 3600_000).getUTCDay(); return day === 0 ? 7 : day; };

async function harness({ testMode = true } = {}) {
  const { query, client } = await attendanceDatabase();
  const ids = await seedAttendance(query);
  await query(`UPDATE academic_semesters SET is_active=true WHERE id=$1`, [ids.semester]);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m1','teacher-user',$1,'teacher'),('m2','co-teacher-user',$1,'teacher')`, [ids.org]);
  await query(`INSERT INTO organization_entitlements(organization_id,module_key,status,starts_at,changed_by_user_id) VALUES($1,'attendance_beta','active',NOW()-interval '1 day','teacher-user')`, [ids.org]);
  const saved = { query: db.query, connect: db.connect, getSession: auth.api.getSession };
  db.query = query; db.connect = async () => client;
  let currentUser = 'teacher-user';
  auth.api.getSession = async () => ({ user: { id: currentUser, role: 'user' } });
  process.env.ATTENDANCE_TEST_MODE = testMode ? 'true' : 'false'; // read when the router is built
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
  };
  const startBody = (extra = {}) => ({
    timetableEntryId: ids.entry, scheduledDate: karachi(0).slice(0, 10), captureMode: 'teacher_device',
    actualStart: karachi(-5), actualEnd: karachi(55), overrideReason: 'Integration test start', ...extra,
  });
  return { query, ids, call, close, startBody };
}

test('start, foreign stop refused, owner stop returns an unresolved roster', async () => {
  const h = await harness();
  try {
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.ok(Date.parse(started.data.actualEnd) > Date.now()); // the camera panel needs the end time

    const foreign = await h.call(`/teacher/sessions/${started.data.sessionId}/end`, 'POST', undefined, 'co-teacher-user');
    assert.equal(foreign.status, 409);
    assert.match(foreign.data.error.message, /teacher who started/);

    const stopped = await h.call(`/teacher/sessions/${started.data.sessionId}/end`, 'POST');
    assert.equal(stopped.status, 200, JSON.stringify(stopped.data));
    assert.equal(stopped.data.state, 'review');
    assert.equal(stopped.data.summary.unresolved, 3);
    assert.equal(stopped.data.students.length, 3);

    const again = await h.call(`/teacher/sessions/${started.data.sessionId}/end`, 'POST');
    assert.equal(again.status, 409); // a second stop does nothing
  } finally { await h.close(); }
});

test('an expired class in the same room does not block the next start', async () => {
  const h = await harness();
  try {
    const expired = await insertActiveSession(h.query, h.ids, {
      teacherId: h.ids.coTeacher, userId: 'co-teacher-user', startOffset: '-2 hours', endOffset: '-2 seconds', scheduledStart: '2026-02-02T04:00:00Z',
    });
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(started.status, 201, JSON.stringify(started.data));
    const previous = await h.query(`SELECT state FROM class_sessions WHERE id=$1`, [expired]);
    assert.equal(previous.rows[0].state, 'review');
  } finally { await h.close(); }
});

test('a room the timetable gives another course is refused; a free room is accepted', async () => {
  const h = await harness();
  try {
    const course = randomUUID(); const offering = randomUUID();
    await h.query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,'C2','Other')`, [course, h.ids.org, h.ids.department]);
    await h.query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`,
      [offering, h.ids.org, h.ids.department, course, h.ids.semester, h.ids.coTeacher]);
    const from = karachi(-30).slice(11, 16); const to = karachi(30).slice(11, 16);
    if (from < to) { // skip the midnight-wrapping edge of wall-clock time
      await h.query(`INSERT INTO timetable_entries(id,organization_id,department_id,offering_id,room_id,day_of_week,start_time,end_time,effective_from)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'2026-01-01')`, [randomUUID(), h.ids.org, h.ids.department, offering, h.ids.otherRoom, karachiWeekday(), from, to]);
      const refused = await h.call('/teacher/sessions/start', 'POST', h.startBody({ actualRoomId: h.ids.otherRoom }));
      assert.equal(refused.status, 409, JSON.stringify(refused.data));
      assert.match(refused.data.error.message, /gives this room to C2/);
      const sessions = await h.query(`SELECT count(*)::int n FROM class_sessions`);
      assert.equal(sessions.rows[0].n, 0); // nothing partial was created
    }
    const accepted = await h.call('/teacher/sessions/start', 'POST', h.startBody());
    assert.equal(accepted.status, 201, JSON.stringify(accepted.data));
  } finally { await h.close(); }
});

test('issue 11: production-mode start validates real calendar dates (DATE columns as text)', async (t) => {
  const start = karachi(-5); const end = karachi(20);
  const startTime = start.slice(11, 16); const endTime = end.slice(11, 16);
  if (start.slice(0, 10) !== end.slice(0, 10)) return t.skip('class window crosses local midnight; rerun later');
  const breakStart = endTime <= '21:00' ? '21:30' : '02:00';
  const h = await harness({ testMode: false });
  try {
    await h.query(`UPDATE academic_semesters SET active_weekdays=ARRAY[1,2,3,4,5,6,7]::smallint[] WHERE id=$1`, [h.ids.semester]);
    // #12: outside test mode the class must start on its timetabled weekday.
    await h.query(`UPDATE timetable_entries SET day_of_week=$2 WHERE id=$1`, [h.ids.entry, karachiWeekday()]);
    await h.query(`INSERT INTO organization_settings(organization_id,timezone,day_start,day_end,break_start,break_duration_minutes)
      VALUES($1,'Asia/Karachi','00:00','23:59',$2,30)`, [h.ids.org, breakStart]);
    const started = await h.call('/teacher/sessions/start', 'POST', h.startBody({ actualEnd: end }));
    assert.equal(started.status, 201, `${startTime}-${endTime}: ${JSON.stringify(started.data)}`);

    await h.call(`/teacher/sessions/${started.data.sessionId}/end`, 'POST');
    await h.query(`UPDATE timetable_entries SET effective_until='2026-01-31' WHERE id=$1`, [h.ids.entry]);
    const outside = await h.call('/teacher/sessions/start', 'POST', h.startBody({ actualEnd: end }));
    assert.equal(outside.status, 404); // the period filter still rejects dates after effective_until
  } finally { await h.close(); process.env.ATTENDANCE_TEST_MODE = 'true'; }
});
