// HEC/PEC OBE completeness on real PostgreSQL (PGlite + every migration):
// program-level per-student attainment, no mixing of program versions, intake
// filter, coverage, surveys feeding indirect results, student remediation,
// committee meetings, PEO attainment, SAR package and course-file rules.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { db } from "../src/db.js";
import { createAcademicRouter } from "../src/academic-router.js";
import { createObeGovernanceRouter } from "../src/obe-governance-router.js";
import { attendanceDatabase } from "./helpers/attendance-db.js";

test("OBE HEC/PEC completeness routes", async () => {
  const { pg, query, client } = await attendanceDatabase();
  const oldQuery = db.query, oldConnect = db.connect;
  db.query = query; db.connect = async () => client;
  const org = "org-a", department = randomUUID(), semester = randomUUID(), teacher = randomUUID(), teacherPerson = randomUUID();
  await query(`INSERT INTO organization(id,name) VALUES($1,'A')`, [org]);
  await query(`INSERT INTO "user"(id,name) VALUES('admin','Admin'),('reviewer','Reviewer'),('teacher','Teacher')`);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-admin','admin',$1,'owner'),('m-reviewer','reviewer',$1,'org_admin'),('m-teacher','teacher',$1,'member')`, [org]);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,$2,'EE','Electrical')`, [department, org]);
  await query(`INSERT INTO people(id,organization_id,department_id,person_type,name) VALUES($1,$2,$3,'faculty','T')`, [teacherPerson, org, department]);
  await query(`INSERT INTO teachers(id,organization_id,department_id,person_id,user_id) VALUES($1,$2,$3,$4,'teacher')`, [teacher, org, department, teacherPerson]);
  await query(`INSERT INTO academic_semesters(id,organization_id,department_id,name,starts_on,ends_on) VALUES($1,$2,$3,'Fall','2026-09-01','2027-01-31')`, [semester, org, department]);
  const students = [["S1", 2024], ["S2", 2024], ["S3", 2025]].map(([reg, year]) => ({ id: randomUUID(), reg, year }));
  for (const s of students) await query(`INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number,enrollment_year) VALUES($1,$2,$3,'student',$4,$4,$5)`, [s.id, org, department, s.reg, s.year]);
  const courses = {};
  for (const code of ["EE101", "EE201"]) {
    const course = randomUUID(), offering = randomUUID();
    await query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,$4,$4)`, [course, org, department, code]);
    await query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`, [offering, org, department, course, semester, teacher]);
    for (const s of students) await query(`INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)`, [offering, s.id]);
    courses[code] = { course, offering };
  }

  const actor = (id, memberId, role) => ({ user: { id, role: "user" }, memberships: [{ memberId, organizationId: org, role, obeEnabled: true, assessmentsEnabled: true, attendanceEnabled: true }], allMemberships: [{ organizationId: org }] });
  const actors = { admin: actor("admin", "m-admin", "owner"), reviewer: actor("reviewer", "m-reviewer", "org_admin"), teacher: actor("teacher", "m-teacher", "teacher") };
  let current = actors.admin;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.actor = current; next(); });
  app.use(createObeGovernanceRouter());
  app.use(createAcademicRouter());
  app.use((error, _req, res, _next) => res.status(500).json({ error: { message: error.message } }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const expect = async (as, path, method, body, status) => {
    current = actors[as];
    const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  };

  try {
    // PEC program version: 12 GAs, mission, PEO->PLO. Only PLO1/PLO2 get assessed below.
    const program = await expect("admin", "/academics/obe/programs", "POST", { departmentId: department, code: "BSEE", name: "BS Electrical", awardLevel: "Bachelor" }, 201);
    const plos = Array.from({ length: 12 }, (_, i) => ({ code: `PLO${i + 1}`, description: `GA ${i + 1}`, graduateAttribute: `GA${i + 1}` }));
    const versionBody = { effectiveFrom: "2026-09-01", source: "BoS 14", accreditationBody: "PEC", mission: "Serve society through engineering.", plos,
      peos: [{ code: "PEO1", description: "Practice", ploCodes: ["PLO1", "PLO2"] }], curriculum: [{ courseCode: "EE101", creditHours: 3 }, { courseCode: "EE201", creditHours: 1 }] };
    await expect("admin", `/academics/obe/programs/${program.id}/versions`, "POST", { ...versionBody, plos: plos.slice(0, 11) }, 400);
    const version = await expect("admin", `/academics/obe/programs/${program.id}/versions`, "POST", versionBody, 201);
    await expect("reviewer", `/academics/obe/program-versions/${version.id}/publish`, "POST", { reason: "Board of Studies approved" }, 200);

    const spec = (ploCode, extra = {}) => ({ outline: "Outline", clos: [{ code: "CLO1", description: "Design", domain: "cognitive", taxonomyLevel: "C3", knowledgeProfile: ["WK2"], mappings: [{ ploCode, strength: 3 }] }],
      weeklyPlan: [{ week: 1, topic: "Intro" }], assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 10, taxonomyLevel: "C3", assessmentType: "final", ...extra }] });
    for (const [code, ploCode, extra] of [["EE101", "PLO1", {}], ["EE201", "PLO1", { complexProblem: { wp: ["WP1", "WP2"], ea: ["EA1"] } }]]) {
      const created = await expect("admin", "/academics/obe/course-specifications", "POST", { courseId: courses[code].course, programVersionId: version.id, source: "OBE committee", specification: spec(ploCode, extra) }, 201);
      await expect("reviewer", `/academics/obe/course-specifications/${created.id}/approve`, "POST", { reason: "Department review completed" }, 200);
      await expect("admin", `/academics/offerings/${courses[code].offering}/obe/course-specification`, "PUT", { specificationId: created.id }, 200);
    }

    // Coverage: PLO1 assessed by two courses, the others never; WK and CEP reported.
    const coverage = await expect("admin", `/academics/obe/program-versions/${version.id}/coverage?minCourses=2`, "GET", null, 200);
    assert.deepEqual(coverage.plos.find((p) => p.code === "PLO1").assessedBy, ["EE101", "EE201"]);
    assert.ok(coverage.plosBelowMinimum.includes("PLO2"));
    assert.deepEqual(coverage.knowledgeProfile.find((k) => k.code === "WK2").courses, ["EE101", "EE201"]);
    assert.equal(coverage.complexProblems.length, 1);
    await expect("admin", `/academics/obe/program-versions/${version.id}/coverage?minCourses=zero`, "GET", null, 400);

    // Course exit survey feeds the course file's indirect CLO result.
    const ee101 = `/academics/offerings/${courses.EE101.offering}/obe`;
    await expect("teacher", `${ee101}/surveys`, "POST", { periodLabel: "Fall 2026", collectedOn: "2027-01-20", respondents: 3, items: [{ outcomeType: "CLO", outcomeCode: "CLO9", counts: [0, 0, 0, 2, 1] }] }, 400);
    await expect("teacher", `${ee101}/surveys`, "POST", { periodLabel: "Fall 2026", collectedOn: "2027-01-20", respondents: 3, items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 1, 0, 1, 1] }] }, 201);
    const surveys = await expect("teacher", `${ee101}/surveys`, "GET", null, 200);
    assert.equal(surveys.surveys[0].collectedOn, "2027-01-20", "dates are returned as written, never shifted by time zone");
    assert.ok(Math.abs(surveys.indirectResults[0].percentage - 200 / 3) < 1e-9);

    // Course files: marks S1=4/10 (fails CLO1), S2=9, S3=8 in EE101; S1=9, S2=3, S3=8 in EE201.
    const marks = (scores) => students.map((s, i) => ({ studentId: s.id, question: "Q1", score: scores[i] }));
    const base = { feedback: "", marks: [], weeklyPlan: [{ week: 1, topic: "Intro" }], cqi: [], studentTarget: 50, cohortTarget: 60 };
    const scriptEvidence = await expect("teacher", `${ee101}/evidence`, "POST", { evidenceType: "sample_script", title: "Best final", reference: "DMS-1" }, 201);
    const minutes = await expect("teacher", `${ee101}/evidence`, "POST", { evidenceType: "minutes", title: "Not a script", reference: "DMS-2" }, 201);
    await expect("teacher", ee101, "PUT", { revision: 0, document: { ...base, marks: marks([4, 9, 8]), sampleScripts: [{ assessment: "final", band: "best", evidenceId: minutes.id }] } }, 400);
    await expect("teacher", ee101, "PUT", { revision: 0, document: { ...base, marks: marks([4, 9, 8]), sampleScripts: [{ assessment: "final", band: "best", evidenceId: scriptEvidence.id }] } }, 200);
    const saved = await expect("teacher", ee101, "GET", null, 200);
    assert.equal(saved.file.document.indirectSource.closFromSurvey[0], "CLO1", "survey provenance recorded");
    assert.ok(Math.abs(saved.file.document.indirectResults[0].percentage - 200 / 3) < 1e-9);
    assert.deepEqual(saved.scrutiny.missingSampleScripts, [{ assessment: "final", bands: ["average", "worst"] }]);
    assert.ok(saved.attendance && Array.isArray(saved.attendance.students), "course file links the attendance record");

    // FR-OBE-GOV-002: the preparer cannot approve; an independent reviewer can.
    await expect("teacher", `${ee101}/approve`, "POST", { revision: 1 }, 403);
    const ee201 = `/academics/offerings/${courses.EE201.offering}/obe`;
    await expect("admin", ee201, "PUT", { revision: 0, document: { ...base, marks: marks([9, 3, 8]) } }, 200);
    await expect("admin", `${ee201}/approve`, "POST", { revision: 1 }, 409);
    await expect("reviewer", `${ee201}/approve`, "POST", { revision: 1 }, 200);
    await expect("reviewer", `${ee101}/approve`, "POST", { revision: 1 }, 200);

    // Per-student program PLO1: credits 3 (EE101) and 1 (EE201).
    const studentsReport = await expect("admin", `/academics/obe/programs/${program.id}/students`, "GET", null, 200);
    const plo1 = (reg) => studentsReport.students.find((s) => s.registrationNumber === reg).plos.find((p) => p.code === "PLO1");
    assert.equal(plo1("S1").percentage, (40 * 3 + 90) / 4);
    assert.equal(plo1("S1").attained, true, "52.5 >= 50");
    assert.equal(plo1("S2").percentage, (90 * 3 + 30) / 4);
    await expect("teacher", `/academics/obe/programs/${program.id}/students`, "GET", null, 403);
    const batch = await expect("admin", `/academics/obe/programs/${program.id}/attainment?intakeYear=2025`, "GET", null, 200);
    assert.equal(batch.results, null, "class averages are not reported for a batch");
    assert.deepEqual([batch.studentResults[0].assessedStudents, batch.intakeYear], [1, 2025]);
    const all = await expect("admin", `/academics/obe/programs/${program.id}/attainment`, "GET", null, 200);
    assert.deepEqual(all.unweightedCourses, []);
    await expect("admin", `/academics/obe/programs/${program.id}/attainment?intakeYear=1800`, "GET", null, 400);

    // Remediation only for an unmet outcome of an enrolled student.
    const s1 = students[0].id, s2 = students[1].id;
    const plan = await expect("teacher", `${ee101}/remediations`, "POST", { studentId: s1, outcomeCode: "CLO1", plan: "Tutorial and re-test" }, 201);
    assert.equal(plan.baselinePercentage, 40);
    await expect("teacher", `${ee101}/remediations`, "POST", { studentId: s1, outcomeCode: "CLO1", plan: "Duplicate open plan" }, 409);
    await expect("teacher", `${ee101}/remediations`, "POST", { studentId: s2, outcomeCode: "CLO1", plan: "Not needed" }, 409);
    await expect("teacher", `${ee101}/remediations/${plan.id}`, "PUT", { state: "attained", reassessedPercentage: 70, outcomeNote: "Re-test passed" }, 409);
    await expect("teacher", `${ee101}/remediations/${plan.id}`, "PUT", { state: "in_progress" }, 200);
    await expect("teacher", `${ee101}/remediations/${plan.id}`, "PUT", { state: "attained", reassessedPercentage: 70, outcomeNote: "Re-test passed" }, 200);

    // Program surveys, committees, PEO attainment and the SAR package.
    await expect("admin", `/academics/obe/programs/${program.id}/surveys`, "POST", { instrument: "employer", periodLabel: "2027", collectedOn: "2027-03-01", respondents: 4, items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [0, 0, 1, 2, 1] }] }, 201);
    await expect("admin", `/academics/obe/programs/${program.id}/committee-meetings`, "POST", { committee: "industrial_advisory_board", heldOn: "2027-03-05", membersPresent: 6, externalMembersPresent: 0, agenda: "PEO review", decisions: [{ decision: "Keep PEO1", outcomeCodes: ["PEO1"] }] }, 400);
    await expect("admin", `/academics/obe/programs/${program.id}/committee-meetings`, "POST", { committee: "industrial_advisory_board", heldOn: "2027-03-05", membersPresent: 6, externalMembersPresent: 2, agenda: "PEO review", decisions: [{ decision: "Keep PEO1", outcomeCodes: ["PEO1"] }] }, 201);
    const linkable = await expect("admin", `/academics/obe/programs/${program.id}/committee-meetings`, "GET", null, 200);
    assert.deepEqual(linkable.minutes.map((item) => item.id), [minutes.id], "the department's minutes evidence can be linked");
    assert.deepEqual(linkable.cqiActions, []);
    await expect("admin", `/academics/obe/programs/${program.id}/committee-meetings`, "POST", { committee: "board_of_studies", heldOn: "2027-03-06", membersPresent: 5, agenda: "Curriculum", minutesEvidenceId: scriptEvidence.id, decisions: [{ decision: "Revise EE101" }] }, 400);
    await expect("admin", `/academics/obe/programs/${program.id}/committee-meetings`, "POST", { committee: "board_of_studies", heldOn: "2027-03-06", membersPresent: 5, agenda: "Curriculum", minutesEvidenceId: minutes.id, decisions: [{ decision: "Revise EE101" }] }, 201);
    const peo = await expect("teacher", `/academics/obe/programs/${program.id}/peo-attainment`, "GET", null, 200);
    assert.equal(peo.peos[0].indirect.employer.percentage, 75);
    assert.deepEqual(peo.peos[0].plosWithoutResults, ["PLO2"]);
    const sar = await expect("admin", `/academics/obe/programs/${program.id}/sar`, "GET", null, 200);
    assert.equal(sar.programVersion.effectiveFrom, "2026-09-01");
    assert.deepEqual(sar.committees.map((item) => item.held_on), ["2027-03-06", "2027-03-05"]);
    assert.match(sar.disclaimer, /not an official/);
    assert.equal(sar.committees.length, 2);
    assert.deepEqual(sar.remediation, { attained: 1 });
    assert.equal(sar.directAttainment.plos[0].code, "PLO1");
    assert.equal(JSON.stringify(sar).includes(students[0].reg), false, "the SAR package carries no student identities");
    const audits = (await query("SELECT action FROM tenant_audit_events WHERE action = ANY($1::text[]) ORDER BY action", [["EXPORT_OBE_SAR", "PLAN_OBE_REMEDIATION", "RECORD_OBE_COMMITTEE_MEETING", "RECORD_OBE_SURVEY"]])).rows.map((r) => r.action);
    assert.deepEqual([...new Set(audits)], ["EXPORT_OBE_SAR", "PLAN_OBE_REMEDIATION", "RECORD_OBE_COMMITTEE_MEETING", "RECORD_OBE_SURVEY"]);

    // A second program version's approved results are never silently mixed in.
    const v2 = await expect("admin", `/academics/obe/programs/${program.id}/versions`, "POST", { ...versionBody, effectiveFrom: "2027-09-01" }, 201);
    await expect("reviewer", `/academics/obe/program-versions/${v2.id}/publish`, "POST", { reason: "Board of Studies approved" }, 200);
    const third = randomUUID(), thirdOffering = randomUUID();
    await query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,'EE301','EE301')`, [third, org, department]);
    await query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`, [thirdOffering, org, department, third, semester, teacher]);
    for (const s of students) await query(`INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)`, [thirdOffering, s.id]);
    const spec3 = await expect("admin", "/academics/obe/course-specifications", "POST", { courseId: third, programVersionId: v2.id, source: "OBE committee", specification: spec("PLO1") }, 201);
    await expect("reviewer", `/academics/obe/course-specifications/${spec3.id}/approve`, "POST", { reason: "Department review completed" }, 200);
    await expect("admin", `/academics/offerings/${thirdOffering}/obe/course-specification`, "PUT", { specificationId: spec3.id }, 200);
    await expect("admin", `/academics/offerings/${thirdOffering}/obe`, "PUT", { revision: 0, document: { ...base, marks: marks([7, 7, 7]) } }, 200);
    await expect("reviewer", `/academics/offerings/${thirdOffering}/obe/approve`, "POST", { revision: 1 }, 200);
    await expect("admin", `/academics/obe/programs/${program.id}/attainment`, "GET", null, 400);
    const v1Only = await expect("admin", `/academics/obe/programs/${program.id}/attainment?programVersionId=${version.id}`, "GET", null, 200);
    assert.equal(v1Only.programVersion.version, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.query = oldQuery; db.connect = oldConnect;
    await pg.close();
  }
});
