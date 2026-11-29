// Route-level OBE governance rules on real PostgreSQL (PGlite + all migrations):
// validation returns 4xx not 5xx, CQI traceability, separation of duties,
// audit attribution (INV-AUDIT-001) and department scope on program analytics.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { db } from "../src/db.js";
import { createObeGovernanceRouter } from "../src/obe-governance-router.js";
import { attendanceDatabase } from "./helpers/attendance-db.js";

test("OBE governance routes enforce HEC/PEC-informed controls", async () => {
  const { pg, query, client } = await attendanceDatabase();
  const oldQuery = db.query, oldConnect = db.connect;
  db.query = query; db.connect = async () => client;
  const org = "org-a", department = randomUUID(), otherDepartment = randomUUID(), course = randomUUID(), semester = randomUUID(), offering = randomUUID(), otherOffering = randomUUID();
  await query(`INSERT INTO organization(id,name) VALUES($1,'A')`, [org]);
  await query(`INSERT INTO "user"(id,name) VALUES('admin','Admin'),('reviewer','Reviewer'),('teacher','Teacher'),('outsider','Outsider')`);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-admin','admin',$1,'owner'),('m-reviewer','reviewer',$1,'org_admin'),('m-teacher','teacher',$1,'member'),('m-outsider','outsider',$1,'member')`, [org]);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,$3,'SE','Software'),($2,$3,'EE','Electrical')`, [department, otherDepartment, org]);
  const person = randomUUID(), outsiderPerson = randomUUID(), teacher = randomUUID(), outsiderTeacher = randomUUID();
  await query(`INSERT INTO people(id,organization_id,department_id,person_type,name) VALUES($1,$3,$4,'faculty','T'),($2,$3,$5,'faculty','O')`, [person, outsiderPerson, org, department, otherDepartment]);
  await query(`INSERT INTO teachers(id,organization_id,department_id,person_id,user_id) VALUES($1,$3,$4,$5,'teacher'),($2,$3,$6,$7,'outsider')`, [teacher, outsiderTeacher, org, department, person, otherDepartment, outsiderPerson]);
  const spring = randomUUID();
  await query(`INSERT INTO academic_semesters(id,organization_id,department_id,name,starts_on,ends_on) VALUES($1,$2,$3,'Fall','2026-09-01','2027-01-31'),($4,$2,$3,'Spring','2027-02-01','2027-06-30')`, [semester, org, department, spring]);
  await query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,'SE312','Deep Learning')`, [course, org, department]);
  await query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$3,$4,$5,$6,$7),($2,$3,$4,$5,$8,$7)`, [offering, otherOffering, org, department, course, semester, teacher, spring]);
  const courseFile = { outline: "Outline", feedback: "", plos: [{ code: "PLO1", description: "Knowledge" }], clos: [{ code: "CLO1", description: "Explain", plos: ["PLO1"] }], questions: [{ code: "Q1", clo: "CLO1", maximum: 10 }], marks: [], weeklyPlan: [], cqi: [], studentTarget: 50, cohortTarget: 60 };
  await query(`INSERT INTO obe_course_files(id,organization_id,offering_id,revision,document,updated_by) VALUES($1,$2,$3,1,$4::jsonb,'teacher')`, [randomUUID(), org, offering, JSON.stringify(courseFile)]);

  const actors = {
    admin: { user: { id: "admin", role: "user" }, memberships: [{ memberId: "m-admin", organizationId: org, role: "owner", obeEnabled: true }] },
    reviewer: { user: { id: "reviewer", role: "user" }, memberships: [{ memberId: "m-reviewer", organizationId: org, role: "org_admin", obeEnabled: true }] },
    outsider: { user: { id: "outsider", role: "user" }, memberships: [{ memberId: "m-outsider", organizationId: org, role: "teacher", obeEnabled: true }] },
  };
  let actor = actors.admin;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.actor = actor; next(); });
  app.use(createObeGovernanceRouter());
  app.use((error, _req, res, _next) => res.status(500).json({ error: { message: error.message } }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (as, path, method = "GET", body) => {
    actor = actors[as];
    const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };
  const expect = async (as, path, method, body, status) => {
    const result = await call(as, path, method, body);
    assert.equal(result.status, status, `${method} ${path}: ${JSON.stringify(result.data)}`);
    return result.data;
  };
  const audited = async (action) => (await query("SELECT actor_user_id FROM tenant_audit_events WHERE action=$1", [action])).rows.map((row) => row.actor_user_id);
  const offeringPath = `/academics/offerings/${offering}/obe`;

  try {
    // OBE-07: validation failures are client errors, never 500.
    await expect("admin", `${offeringPath}/evidence`, "POST", { evidenceType: "file", title: "x", reference: "x" }, 400);
    await expect("admin", `${offeringPath}/moderations`, "POST", { stage: "never" }, 400);
    const evidence = await expect("admin", `${offeringPath}/evidence`, "POST", { evidenceType: "rubric", title: "Final rubric", reference: "DMS-42" }, 201);
    const foreignEvidence = await expect("admin", `/academics/offerings/${otherOffering}/obe/evidence`, "POST", { evidenceType: "rubric", title: "Other", reference: "DMS-43" }, 201);
    // OBE-08: evidence registration is attributed.
    assert.deepEqual(await audited("ADD_OBE_EVIDENCE"), ["admin", "admin"]);

    const cqi = { outcomeCode: "CLO1", rootCause: "Weak prerequisite", action: "Diagnostic exercise", successMeasure: "+5 points", dueOn: "2026-12-15" };
    await expect("admin", `${offeringPath}/cqi`, "POST", { ...cqi, dueOn: "2026-02-30" }, 400);
    // OBE-07: CQI must trace to a real outcome and to this offering's evidence.
    await expect("admin", `${offeringPath}/cqi`, "POST", { ...cqi, outcomeCode: "CLO9" }, 400);
    await expect("admin", `${offeringPath}/cqi`, "POST", { ...cqi, evidenceIds: [foreignEvidence.id] }, 400);
    const action = await expect("admin", `${offeringPath}/cqi`, "POST", { ...cqi, evidenceIds: [evidence.id] }, 201);
    assert.deepEqual(await audited("CREATE_CQI_ACTION"), ["admin"]);
    // OBE-09: the proposer cannot approve their own improvement action.
    await expect("admin", `${offeringPath}/cqi/${action.id}`, "PUT", { state: "approved" }, 409);
    await expect("reviewer", `${offeringPath}/cqi/${action.id}`, "PUT", { state: "approved" }, 200);
    assert.deepEqual(await audited("TRANSITION_CQI_ACTION"), ["reviewer"]);

    // OBE-09: program versions and course specifications need an independent approver.
    const program = await expect("admin", "/academics/obe/programs", "POST", { departmentId: department, code: "BSSE", name: "BS Software Engineering", awardLevel: "Bachelor" }, 201);
    const version = await expect("admin", `/academics/obe/programs/${program.id}/versions`, "POST", { effectiveFrom: "2026-09-01", source: "Board of Studies minutes 12", peos: [{ code: "PEO1", description: "Practice" }], plos: [{ code: "PLO1", description: "Knowledge", domain: "cognitive" }] }, 201);
    await expect("admin", `/academics/obe/program-versions/${version.id}/publish`, "POST", { reason: "Board approved" }, 409);
    await expect("reviewer", `/academics/obe/program-versions/${version.id}/publish`, "POST", {}, 400);
    await expect("reviewer", `/academics/obe/program-versions/${version.id}/publish`, "POST", { reason: "Board of Studies approved" }, 200);
    const specification = { outline: "Approved outline", clos: [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", mappings: [{ ploCode: "PLO1", strength: 3 }] }], weeklyPlan: [{ week: 1, topic: "Intro" }], assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 10 }] };
    // OBE-07: a missing source is a 400, not a database CHECK failure surfacing as 500.
    await expect("admin", "/academics/obe/course-specifications", "POST", { courseId: course, programVersionId: version.id, specification }, 400);
    const spec = await expect("admin", "/academics/obe/course-specifications", "POST", { courseId: course, programVersionId: version.id, source: "Department OBE committee", specification }, 201);
    await expect("admin", `/academics/obe/course-specifications/${spec.id}/approve`, "POST", { reason: "Reviewed" }, 409);
    await expect("reviewer", `/academics/obe/course-specifications/${spec.id}/approve`, "POST", { reason: "Department academic review completed" }, 200);
    await expect("admin", `/academics/offerings/${otherOffering}/obe/course-specification`, "PUT", { specificationId: spec.id }, 200);
    assert.deepEqual(await audited("ASSIGN_COURSE_SPECIFICATION"), ["admin"]);

    // OBE-10: program analytics validate the target and respect department scope.
    await expect("admin", `/academics/obe/programs/${program.id}/attainment?target=abc`, "GET", null, 400);
    await expect("admin", `/academics/obe/programs/${program.id}/longitudinal?target=150`, "GET", null, 400);
    await expect("admin", `/academics/obe/programs/${program.id}/attainment?target=60`, "GET", null, 200);
    await expect("outsider", `/academics/obe/programs/${program.id}/attainment`, "GET", null, 404);
    await expect("outsider", `/academics/obe/programs/${program.id}/longitudinal`, "GET", null, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.query = oldQuery; db.connect = oldConnect;
    await pg.close();
  }
});
