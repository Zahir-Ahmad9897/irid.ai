// Attendance report correctness: disposition exclusion (migration 121),
// the system-default policy, and camera-vs-manual evidence provenance.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { attendanceSummary, attendanceEvidenceTotals } from '../src/academic-policy.js';
import { db } from '../src/db.js';
import { createAcademicRouter, DEFAULT_ATTENDANCE_RULES } from '../src/academic-router.js';
import { attendanceDatabase, seedAttendance } from './helpers/attendance-db.js';

const rules = { minimumAttendance: 75, basis: 'session', lateCredit: 1, excused: 'exclude', editHours: 24, lecture: { mid: 25, final: 75 }, lab: { task: 100 } };
const finalized = (status, evidence_status = 'live_match') => ({ state: 'finalized', status, evidence_status });

for (const state of ['rejected', 'deleted', 'cancelled']) {
  test(`${state} sessions are excluded from the denominator and from pending`, () => {
    const rows = [finalized('present'), finalized('present'), finalized('present'), finalized('absent', 'not_seen'),
      { state, status: 'unresolved', evidence_status: 'not_seen' }, { state, status: 'absent', evidence_status: 'manual' }];
    const summary = attendanceSummary(rows, rules);
    assert.equal(summary.pending, 0);
    assert.equal(summary.totalClasses, 4);
    assert.equal(summary.possible, 4);
    assert.equal(summary.percentage, 75);
    assert.equal(summary.eligible, true);
  });
}

test('non-terminal unfinished sessions still hold eligibility pending', () => {
  for (const state of ['scheduled', 'active', 'review']) {
    const summary = attendanceSummary([finalized('present'), { state, status: 'present', evidence_status: 'live_match' }], rules);
    assert.equal(summary.pending, 1);
    assert.equal(summary.eligible, null);
  }
});

test('attended records are split by camera evidence vs manual entry', () => {
  const summary = attendanceSummary([
    finalized('present', 'live_match'), finalized('late', 'live_match'),
    finalized('present', 'manual'), finalized('late', 'uncertain'), finalized('present', 'not_seen'),
    finalized('absent', 'live_match'), finalized('excused', 'manual'),
    { state: 'review', status: 'present', evidence_status: 'live_match' },
    { state: 'rejected', status: 'present', evidence_status: 'manual' },
  ], rules);
  assert.equal(summary.presentByCamera, 2);
  assert.equal(summary.presentByManual, 3);
  const totals = attendanceEvidenceTotals([summary, { presentByCamera: 3, presentByManual: 0 }]);
  assert.deepEqual(totals, { presentByCamera: 5, presentByManual: 3, manualSharePercentage: 37.5 });
  assert.equal(attendanceEvidenceTotals([]).manualSharePercentage, null);
});

test('system default attendance policy is 75% and valid', () => {
  assert.equal(DEFAULT_ATTENDANCE_RULES.minimumAttendance, 75);
  assert.equal(attendanceSummary([finalized('present'), finalized('present'), finalized('present'), finalized('absent')], DEFAULT_ATTENDANCE_RULES).eligible, true);
});

test('offering attendance report (PostgreSQL) excludes rejected/deleted sessions and reports evidence provenance', async () => {
  const { pg, query, client } = await attendanceDatabase();
  const oldQuery = db.query, oldConnect = db.connect;
  db.query = query; db.connect = async () => client;
  let server;
  try {
    const ids = await seedAttendance(query, { students: 2 });
    await query(`INSERT INTO "user"(id,name) VALUES('admin','Admin')`);
    await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m','admin',$1,'owner')`, [ids.org]);
    const [s0, s1] = ids.students;
    let classNumber = 0;
    const session = async (state, records) => {
      const id = randomUUID();
      classNumber += 1;
      const extra = {
        finalized: ['finalized_at,finalized_by_user_id', "NOW(),'teacher-user'"],
        rejected: ['rejected_at,rejected_by_user_id,rejection_reason', "NOW(),'admin','Wrong class recorded'"],
        deleted: ['deleted_at,deleted_by_user_id,deletion_reason', "NOW(),'admin','Duplicate session'"],
      }[state] || ['', ''];
      await query(`INSERT INTO class_sessions(id,organization_id,department_id,timetable_entry_id,offering_id,class_number,teacher_id,
          scheduled_room_id,actual_room_id,scheduled_start,scheduled_end,actual_start,actual_end,state,started_by_user_id${extra[0] ? ',' + extra[0] : ''})
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,NOW()-interval '2 hours',NOW()-interval '30 minutes',NOW()-interval '2 hours',NOW()-interval '30 minutes',$9,'teacher-user'${extra[1] ? ',' + extra[1] : ''})`,
      [id, ids.org, ids.department, ids.entry, ids.offering, classNumber, ids.teacher, ids.room, state]);
      for (const [student, status, evidence] of records) {
        await query(`INSERT INTO attendance_records(session_id,student_id,status,evidence_status,reviewed_by_user_id) VALUES($1,$2,$3,$4,$5)`,
          [id, student, status, evidence, status === 'unresolved' || evidence === 'live_match' ? null : 'teacher-user']);
      }
    };
    await session('finalized', [[s0, 'present', 'live_match'], [s1, 'present', 'manual']]);
    await session('finalized', [[s0, 'present', 'live_match'], [s1, 'late', 'uncertain']]);
    await session('finalized', [[s0, 'present', 'live_match'], [s1, 'absent', 'not_seen']]);
    await session('rejected', [[s0, 'unresolved', 'not_seen'], [s1, 'unresolved', 'not_seen']]);
    await session('deleted', [[s0, 'unresolved', 'not_seen'], [s1, 'present', 'manual']]);

    const actor = { user: { id: 'admin', role: 'user' }, memberships: [{ memberId: 'm', organizationId: ids.org, role: 'owner', attendanceEnabled: true, assessmentsEnabled: true, obeEnabled: true }], allMemberships: [{ organizationId: ids.org }] };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.actor = actor; next(); });
    app.use(createAcademicRouter());
    app.use((err, _req, res, _next) => res.status(500).json({ error: { message: err.message } }));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/academics/offerings/${ids.offering}/attendance`;

    const response = await fetch(base);
    const report = await response.json();
    assert.equal(response.status, 200, JSON.stringify(report));
    assert.equal(report.policySource, 'system_default');
    assert.equal(report.rules.minimumAttendance, 75);
    const byId = Object.fromEntries(report.students.map((s) => [s.id, s]));
    assert.equal(byId[s0].pending, 0);
    assert.equal(byId[s0].totalClasses, 3);
    assert.equal(byId[s0].eligible, true);
    assert.equal(byId[s0].presentByCamera, 3);
    assert.equal(byId[s0].presentByManual, 0);
    assert.equal(byId[s1].pending, 0);
    assert.equal(byId[s1].totalClasses, 3);
    assert.equal(byId[s1].eligible, false);
    assert.equal(byId[s1].presentByCamera, 0);
    assert.equal(byId[s1].presentByManual, 2);
    assert.deepEqual(report.evidence, { presentByCamera: 3, presentByManual: 2, manualSharePercentage: 40 });

    const csvResponse = await fetch(base + '?format=csv');
    const text = await csvResponse.text();
    assert.equal(csvResponse.status, 200);
    assert.match(text.split('\r\n')[0], /"Attended \(present\/late\) - camera match","Attended \(present\/late\) - manual entry","Policy ID","Policy source","Minimum attendance %"/);
    assert.match(text, /"system_default","75"/);
    assert.match(text, /"Manual entry share of attended %","40.00"/);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    db.query = oldQuery; db.connect = oldConnect;
    await pg.close();
  }
});
