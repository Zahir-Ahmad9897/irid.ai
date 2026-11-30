// SQA (independent) tests: backend attendance/edge SQL executed verbatim on
// real PostgreSQL (PGlite + every backend migration). The SQL text is read
// from the Python sources at test time, so these tests follow the code.
// Tests whose name starts with "SQA-DEFECT" are expected to fail on the
// current code and document a defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { attendanceDatabase, seedAttendance, insertActiveSession } from './helpers/attendance-db.js';

const backend = (path) => new URL(`../../backend/${path}`, import.meta.url);

/** Triple-quoted SQL strings inside one Python function. */
async function pythonSql(path, functionName) {
  const source = await readFile(backend(path), 'utf8');
  const start = source.indexOf(`def ${functionName}(`);
  assert.ok(start >= 0, `${functionName} not found in ${path}`);
  const next = source.slice(start + 4).search(/\ndef |\n# ----/);
  const body = next < 0 ? source.slice(start) : source.slice(start, start + 4 + next);
  return [...body.matchAll(/f?"""([\s\S]*?)"""/g)].map((m) => m[1]).filter((sql) => /\b(SELECT|UPDATE|INSERT|DELETE)\b/.test(sql));
}

/** psycopg -> PostgreSQL placeholders. Named: %(x)s ; positional: %s. */
function toPg(sql, params) {
  if (Array.isArray(params)) {
    let n = 0;
    return { text: sql.replace(/%s/g, () => `$${++n}`), values: params };
  }
  const names = [];
  const text = sql.replace(/%\((\w+)\)s/g, (_m, name) => {
    if (!names.includes(name)) names.push(name);
    return `$${names.indexOf(name) + 1}`;
  });
  return { text, values: names.map((name) => params[name] ?? null) };
}

async function setup() {
  const { pg, query } = await attendanceDatabase();
  const ids = await seedAttendance(query);
  const camera = randomUUID();
  await query(`INSERT INTO "user"(id,name) VALUES('admin-user','Admin')`);
  await query(`INSERT INTO cameras(id,organization_id,department_id,name,location,purpose,source_type,room_id,processing_profile)
    VALUES($1,$2,$3,'Room 1 camera','Room 1','attendance','rtsp',$4,'scrfd_minifasnet')`, [camera, ids.org, ids.department, ids.room]);
  for (const student of ids.students) {
    await query(`INSERT INTO biometric_identity_records(id,organization_id,department_id,gallery_name,display_name,enrolled_by_user_id,person_id,enrollment_state)
      VALUES($1,$2,$3,$4,$4,'teacher-user',$5,'active')`, [randomUUID(), ids.org, ids.department, `g-${student}`, student]);
  }
  const run = async (sql, params) => { const q = toPg(sql, params); return pg.query(q.text, q.values); };
  return { pg, query, ids, camera, run };
}

/** Python mark_live_match: both statements in one transaction; same return contract. */
async function markLiveMatch(h, sessionId, org, person, similarity, seenAt = null) {
  const [lock, update] = await pythonSql('api/repositories/attendance.py', 'mark_live_match');
  const params = { session: sessionId, org, person, similarity, seen: seenAt };
  await h.pg.query('BEGIN');
  try {
    const active = await h.run(lock, params);
    if (!active.rows.length) { await h.pg.query('COMMIT'); return null; }
    const updated = await h.run(update, params);
    await h.pg.query('COMMIT');
    return updated.rows.length > 0;
  } catch (error) { await h.pg.query('ROLLBACK'); throw error; }
}

async function findActiveSession(h, camera, org, capturedAt) {
  const [sql] = await pythonSql('api/repositories/edge.py', 'find_active_session');
  const result = await h.run(sql, [camera, org, capturedAt, capturedAt]);
  return result.rows[0]?.id ?? null;
}

const sessionTimes = async (h, session) => (await h.query(`SELECT actual_start,actual_end FROM class_sessions WHERE id=$1`, [session])).rows[0];
const iso = (date, ms = 0) => new Date(date.getTime() + ms).toISOString();

test('SQA FR-ATTEND-EDGE-002 find_active_session boundaries on real PostgreSQL', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera });
  const { actual_start: start } = await sessionTimes(h, session);
  assert.equal(await findActiveSession(h, h.camera, h.ids.org, iso(start)), session, 'capture exactly at actual_start belongs to the class');
  assert.equal(await findActiveSession(h, h.camera, h.ids.org, iso(start, -1)), null, '1 ms before start is ignored');
  assert.equal(await findActiveSession(h, h.camera, 'org-b', iso(start, 1000)), null, 'other tenant never resolves the session');
  await h.query(`UPDATE class_sessions SET state='review' WHERE id=$1`, [session]);
  assert.equal(await findActiveSession(h, h.camera, h.ids.org, iso(start, 1000)), null, 'a session in review takes no edge evidence');
});

test('SQA FR-ATTEND-EDGE-002 mark_live_match: capture-time window, LEAST/GREATEST, tenant and state guards', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera, startOffset: '-30 minutes' });
  const { actual_start: start } = await sessionTimes(h, session);
  const [s0, s1, s2] = h.ids.students;
  assert.equal(await markLiveMatch(h, session, h.ids.org, s0, 0.61, iso(start, -1)), null, 'captured before start');
  assert.equal(await markLiveMatch(h, session, 'org-b', s0, 0.61, iso(start, 60_000)), null, 'other tenant');
  assert.equal(await markLiveMatch(h, session, h.ids.org, s0, 0.61, iso(start, 20 * 60_000)), true);
  assert.equal(await markLiveMatch(h, session, h.ids.org, s0, 0.55, iso(start, 5 * 60_000)), true, 'out-of-order older crop');
  const row = (await h.query(`SELECT evidence_status,first_seen_at,last_seen_at,best_similarity FROM attendance_records WHERE session_id=$1 AND student_id=$2`, [session, s0])).rows[0];
  assert.equal(row.evidence_status, 'live_match');
  assert.equal(row.first_seen_at.toISOString(), iso(start, 5 * 60_000), 'first_seen is the earliest capture');
  assert.equal(row.last_seen_at.toISOString(), iso(start, 20 * 60_000), 'last_seen is the latest capture');
  assert.equal(Number(row.best_similarity).toFixed(2), '0.61');
  await h.query(`UPDATE biometric_identity_records SET archived_at=NOW() WHERE person_id=$1`, [s1]);
  assert.equal(await markLiveMatch(h, session, h.ids.org, s1, 0.7, iso(start, 60_000)), false, 'archived enrollment cannot be marked');
  assert.equal(await markLiveMatch(h, session, h.ids.org, randomUUID(), 0.7, iso(start, 60_000)), false, 'non-roster person');
  await h.query(`UPDATE class_sessions SET state='review' WHERE id=$1`, [session]);
  assert.equal(await markLiveMatch(h, session, h.ids.org, s2, 0.7, iso(start, 60_000)), null, 'review state is closed');
});

test('SQA INV-AUTH/RLS: as a NOBYPASSRLS role, another tenant cannot see or mark the session', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera });
  const { actual_start: start } = await sessionTimes(h, session);
  await h.pg.exec(`CREATE ROLE sqa_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO sqa_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO sqa_app;`);
  await h.pg.exec(`SET ROLE sqa_app`);
  try {
    await h.pg.query(`SELECT set_config('iridai.tenant_id','org-b',false)`);
    assert.equal(await markLiveMatch(h, session, h.ids.org, h.ids.students[0], 0.7, iso(start, 1000)), null, 'tenant org-b must not lock org-a session');
    const leaked = await h.pg.query(`SELECT count(*)::int n FROM attendance_records WHERE session_id=$1`, [session]);
    assert.equal(leaked.rows[0].n, 0, 'attendance_records of org-a are invisible to org-b');
    await h.pg.query(`SELECT set_config('iridai.tenant_id','org-a',false)`);
    assert.equal(await markLiveMatch(h, session, h.ids.org, h.ids.students[0], 0.7, iso(start, 1000)), true, 'own tenant works under RLS');
  } finally { await h.pg.exec('RESET ROLE'); }
});

test('SQA migration 142: candidate only on Review events, and only a same-tenant person', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera });
  const insert = (outcome, candidate) => h.query(`INSERT INTO recognition_events(id,organization_id,camera_id,track_id,revision,outcome,
      review_state,captured_at,attendance_session_id,candidate_person_id)
    VALUES($1,$2,$3,'t',1,$4,'pending',NOW(),$5,$6)`, [randomUUID(), h.ids.org, h.camera, outcome, session, candidate]);
  await insert('review', h.ids.students[0]);
  await assert.rejects(insert('unknown', h.ids.students[0]), /candidate_review_check/);
  await assert.rejects(insert('spoof_suspected', h.ids.students[0]), /candidate_review_check/);
  // Other-tenant candidate: only enforced by RLS for the application role.
  await h.query(`INSERT INTO organization(id,name) VALUES('org-b','B')`);
  const foreign = randomUUID(); const foreignDept = randomUUID();
  await h.query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-b','DB','Dept B')`, [foreignDept]);
  await h.query(`INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number) VALUES($1,'org-b',$2,'student','Foreign','F-1')`, [foreign, foreignDept]);
  await h.pg.exec(`CREATE ROLE sqa_app2 NOLOGIN NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO sqa_app2; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO sqa_app2;`);
  await h.pg.exec('SET ROLE sqa_app2');
  try {
    await h.pg.query(`SELECT set_config('iridai.tenant_id','org-a',false)`);
    await assert.rejects(insert('review', foreign), /row-level security|policy/);
    await insert('review', h.ids.students[1]);
  } finally { await h.pg.exec('RESET ROLE'); }
});

/** Python reassign attendance UPDATE (edge_admin._mark_reviewed_attendance). */
async function reviewerConfirm(h, session, student, capturedAt) {
  const [update] = await pythonSql('api/services/edge_admin.py', '_mark_reviewed_attendance');
  const result = await h.run(update, ['uncertain', 'admin-user', 'Room camera possible match confirmed by a reviewer',
    capturedAt, capturedAt, capturedAt, session, student]);
  return result.rows.length > 0;
}

test('SQA FR-ATTEND-EDGE-010 reviewer reassign SQL: marks unresolved roster rows only, never overrides a live match', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera });
  const { actual_start: start } = await sessionTimes(h, session);
  const [s0, s1] = h.ids.students;
  assert.equal(await markLiveMatch(h, session, h.ids.org, s0, 0.7, iso(start, 1000)), true);
  assert.equal(await reviewerConfirm(h, session, s0, iso(start, 2000)), false, 'live_match row is not relabelled');
  assert.equal(await reviewerConfirm(h, session, s1, iso(start, 2000)), true);
  const row = (await h.query(`SELECT status,evidence_status FROM attendance_records WHERE session_id=$1 AND student_id=$2`, [session, s1])).rows[0];
  assert.deepEqual(row, { status: 'present', evidence_status: 'uncertain' });
});

test('SQA-DEFECT FR-ATTEND-LATE-017: a reviewer-confirmed camera sighting captured after the grace is not drafted late', async () => {
  // Same class, same capture time: a live match 30 min after start is drafted
  // `late` at close, but a reviewer reassign of a sighting captured at the same
  // time records `present`, because it sets status directly and close only
  // applies the late rule to live_match/unresolved rows.
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera, startOffset: '-40 minutes' });
  const { actual_start: start } = await sessionTimes(h, session);
  const [s0, s1] = h.ids.students;
  const late = iso(start, 30 * 60_000);
  assert.equal(await markLiveMatch(h, session, h.ids.org, s0, 0.7, late), true);
  assert.equal(await reviewerConfirm(h, session, s1, late), true);
  const { closeClassSession } = await import('../src/attendance-lifecycle.js');
  await h.pg.query('BEGIN');
  await closeClassSession({ query: (sql, params) => h.query(sql, params) }, { sessionId: session, organizationId: h.ids.org, automatic: true });
  await h.pg.query('COMMIT');
  const rows = new Map((await h.query(`SELECT student_id,status FROM attendance_records WHERE session_id=$1`, [session])).rows.map((r) => [r.student_id, r.status]));
  assert.equal(rows.get(s0), 'late', 'camera live match 30 min late is drafted late');
  assert.equal(rows.get(s1), 'late', 'reviewer-confirmed sighting captured 30 min late should be drafted late too');
});

test('SQA FR-ATTEND-LATE-017 boundary: first seen exactly at start+10 min is present, +1 s is late', async () => {
  const h = await setup();
  const session = await insertActiveSession(h.query, h.ids, { cameraId: h.camera, startOffset: '-40 minutes' });
  const { actual_start: start } = await sessionTimes(h, session);
  const [s0, s1, s2] = h.ids.students;
  await markLiveMatch(h, session, h.ids.org, s0, 0.7, iso(start, 10 * 60_000));
  await markLiveMatch(h, session, h.ids.org, s1, 0.7, iso(start, 10 * 60_000 + 1000));
  await markLiveMatch(h, session, h.ids.org, s2, 0.7, iso(start));
  const { closeClassSession } = await import('../src/attendance-lifecycle.js');
  await closeClassSession({ query: (sql, params) => h.query(sql, params) }, { sessionId: session, organizationId: h.ids.org, automatic: true });
  const rows = new Map((await h.query(`SELECT student_id,status FROM attendance_records WHERE session_id=$1`, [session])).rows.map((r) => [r.student_id, r.status]));
  assert.deepEqual([rows.get(s0), rows.get(s1), rows.get(s2)], ['present', 'late', 'present']);
  const audit = (await h.query(`SELECT actor_user_id,action,after_values FROM tenant_audit_events WHERE target_id=$1`, [session])).rows[0];
  assert.equal(audit.action, 'AUTO_END_CLASS');
  assert.equal(audit.actor_user_id, null);
  assert.equal(audit.after_values.system, true);
});
