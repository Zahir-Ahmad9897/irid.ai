// SQA (independent) tests for the OBE HEC/PEC additions: validators at their
// boundaries, the AI-review privacy scrubber, the AI claim check, and
// tenant/department scope on the program routes (PGlite + every migration).
// Tests named "SQA-DEFECT" documented a defect found during SQA; they pass
// once the defect is fixed.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { db } from "../src/db.js";
import { createObeGovernanceRouter } from "../src/obe-governance-router.js";
import { attendanceDatabase } from "./helpers/attendance-db.js";
import { validateSurvey, surveyOutcomePercentages, validateRemediation, validateRemediationTransition, validateCommitteeMeeting, isCalendarDate } from "../src/obe-governance.js";
import { validateComplexProblem, validateKnowledgeProfile, validateGraduateAttribute } from "../src/obe-accreditation.js";
import { questionLevelProblem } from "../src/obe-taxonomy.js";
import { createScrubber, scrubCourseFileText } from "../src/obe-privacy.js";
import { minimizeObeEvidenceForAgents } from "../src/obe.js";
import { checkAgentClaims } from "../src/obe-agent-guard.js";

// ---- Validators at their boundaries -----------------------------------------
const clos = () => new Set(["CLO1", "CLO2"]);
const survey = (over = {}) => ({ instrument: "course_exit", periodLabel: "Fall 2026", collectedOn: "2027-01-20", respondents: 4,
  items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 1, 1, 2] }], ...over });

test("SQA survey validation rejects every out-of-range input", () => {
  assert.equal(validateSurvey(survey(), clos).respondents, 4);
  const bad = [
    survey({ collectedOn: "2027-02-30" }), survey({ respondents: 0 }), survey({ respondents: 2.5 }), survey({ invited: 3 }),
    survey({ agreeThreshold: 1 }), survey({ agreeThreshold: 6 }), survey({ items: [] }),
    survey({ items: [{ outcomeType: "PLO", outcomeCode: "PLO1", counts: [0, 0, 0, 0, 1] }] }), // course exit is CLO only
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO9", counts: [0, 0, 0, 0, 1] }] }), // unknown CLO
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 0, 1] }, { outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 0, 1] }] }),
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 1] }] }), // four levels
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 0, 5] }] }), // more answers than respondents
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 0, 0] }] }), // no answers
    survey({ items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, -1, 0, 0, 2] }] }),
    survey({ instrument: "exit" }),
  ];
  for (const input of bad) assert.throws(() => validateSurvey(input, clos), undefined, JSON.stringify(input));
});

test("SQA survey percentage uses the agreement level as an inclusive bound", () => {
  const [item] = surveyOutcomePercentages({ agreeThreshold: 4, items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 1, 1, 2] }] });
  assert.equal(item.percentage, 75);
  const [strict] = surveyOutcomePercentages({ agreeThreshold: 5, items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 1, 1, 2] }] });
  assert.equal(strict.percentage, 50);
});

test("SQA calendar dates: leap years and impossible dates", () => {
  assert.equal(isCalendarDate("2028-02-29"), true);
  for (const value of ["2027-02-29", "2027-13-01", "2027-1-01", "27-01-01", "2027-01-01T00:00:00Z", "", null]) assert.equal(isCalendarDate(value), false, String(value));
});

test("SQA remediation state machine has no shortcuts and no exits from final states", () => {
  const done = { state: "attained", reassessedPercentage: 70, outcomeNote: "Re-test passed" };
  assert.throws(() => validateRemediationTransition("planned", done), /Invalid/);
  for (const from of ["attained", "not_attained"]) for (const state of ["planned", "in_progress", "attained", "not_attained"])
    assert.throws(() => validateRemediationTransition(from, { ...done, state }), /Invalid/, `${from} -> ${state}`);
  for (const reassessedPercentage of [-0.01, 100.01, NaN, Infinity, "70", null])
    assert.throws(() => validateRemediationTransition("in_progress", { ...done, reassessedPercentage }), undefined, String(reassessedPercentage));
  assert.throws(() => validateRemediationTransition("in_progress", { ...done, outcomeNote: "ok" }));
  assert.equal(validateRemediationTransition("in_progress", { ...done, reassessedPercentage: 100 }).reassessedPercentage, 100);
  assert.throws(() => validateRemediation({ studentId: "not-a-uuid", outcomeCode: "CLO1", plan: "Tutorial" }));
  assert.throws(() => validateRemediation({ studentId: randomUUID(), outcomeCode: "CLO1", plan: "Tut" }));
  assert.throws(() => validateRemediation({ studentId: randomUUID(), outcomeCode: "CLO1", plan: "Tutorial", dueOn: "2027-02-30" }));
});

test("SQA committee meeting rules: quorum, industry member, outcome and CQI links", () => {
  const scope = { outcomeCodes: new Set(["PEO1", "PLO1"]), cqiIds: new Set(["c1"]) };
  const meeting = (over = {}) => ({ committee: "board_of_studies", heldOn: "2027-03-05", membersPresent: 5, externalMembersPresent: 1, agenda: "Review",
    decisions: [{ decision: "Revise CLO2", outcomeCodes: ["PLO1", "PLO1"], cqiActionId: "c1" }], ...over });
  assert.deepEqual(validateCommitteeMeeting(meeting(), scope).decisions[0].outcomeCodes, ["PLO1"], "duplicate outcome codes are removed");
  const bad = [
    meeting({ committee: "industrial_advisory_board", externalMembersPresent: 0 }), meeting({ externalMembersPresent: 6 }),
    meeting({ membersPresent: 0 }), meeting({ membersPresent: 501 }), meeting({ heldOn: "2027-02-30" }), meeting({ committee: "senate" }),
    meeting({ decisions: [] }), meeting({ decisions: Array.from({ length: 51 }, () => ({ decision: "x" })) }),
    meeting({ decisions: [{ decision: "x", outcomeCodes: ["PLO9"] }] }), meeting({ decisions: [{ decision: "x", cqiActionId: "c2" }] }),
  ];
  for (const input of bad) assert.throws(() => validateCommitteeMeeting(input, scope), undefined, JSON.stringify(input).slice(0, 120));
});

test("SQA PEC vocabularies: complex problems need WP1 and one more attribute", () => {
  assert.throws(() => validateComplexProblem({ wp: ["WP2"], ea: [] }, "Q1"));
  assert.throws(() => validateComplexProblem({ wp: ["WP1"], ea: [] }, "Q1"));
  assert.throws(() => validateComplexProblem({ wp: ["WP1", "WP8"], ea: [] }, "Q1"));
  assert.throws(() => validateComplexProblem({ wp: ["WP1", "WP2"], ea: ["EA6"] }, "Q1"));
  assert.doesNotThrow(() => validateComplexProblem({ wp: ["WP1", "WP7"], ea: ["EA5"] }, "Q1"));
  assert.throws(() => validateKnowledgeProfile(["WK9"], "CLO1"));
  assert.throws(() => validateGraduateAttribute("GA13", "PLO1"));
  assert.equal(questionLevelProblem("C3", "C3"), null);
  assert.ok(questionLevelProblem("C1", "C3"), "a question below its CLO level is reported");
  assert.ok(questionLevelProblem("P3", "C3"), "a question outside its CLO domain is reported");
});

// ---- Privacy scrubber -------------------------------------------------------
const roster = [{ name: "Ayesha Khan", registration_number: "2021-EE-123" }, { name: "محمد علی", registrationNumber: "2021-EE-124" }, { name: "O'Brien (Jr.)", registration_number: "X1" }];

test("SQA scrubber: Unicode names, regex characters and registration-number boundaries", () => {
  const { scrubText } = createScrubber(roster);
  assert.equal(scrubText("محمد علی نے لیب چھوڑی"), "[student] نے لیب چھوڑی");
  assert.equal(scrubText("Ask O'Brien (Jr.) today"), "Ask [student] today");
  assert.equal(scrubText("2021-EE-123 and 2021-EE-1234"), "[student] and 2021-EE-1234", "a longer number is a different student");
  assert.equal(scrubText("X1"), "X1", "identifiers under 3 characters are not used");
  assert.equal(scrubText("+44 20 7946 0958, 0092-300-1234567"), "[phone], [phone]");
  assert.equal(scrubText("Target 62.5% in 2026-09-01, 45 marks"), "Target 62.5% in 2026-09-01, 45 marks");
});

test("SQA-DEFECT scrubber: free text in fields it does not list still reaches the AI review", () => {
  const doc = { outline: "o", feedback: "f", clos: [{ code: "CLO1", description: "Explain", plos: ["PLO1"], remarks: "Ayesha Khan struggled" }], plos: [{ code: "PLO1", description: "K" }],
    questions: [{ code: "Q1", clo: "CLO1", maximum: 10 }], marks: [{ studentId: "s1", question: "Q1", score: 8 }], weeklyPlan: [{ week: 1, topic: "Intro" }], cqi: [], studentTarget: 50, cohortTarget: 60,
    notes: "Call ayesha@uni.edu", sampleScripts: [{ assessment: "Q1", band: "best", evidenceId: randomUUID(), comment: "Script of 2021-EE-123" }] };
  const evidence = minimizeObeEvidenceForAgents(doc, ["s1"], roster);
  const sent = JSON.stringify(evidence);
  for (const secret of ["Ayesha", "ayesha@uni.edu", "2021-EE-123"]) assert.equal(sent.includes(secret), false, `${secret} leaked`);
  assert.equal(evidence.sampleScripts[0].evidenceId, doc.sampleScripts[0].evidenceId, "IDs stay unchanged");
  assert.deepEqual(evidence.clos[0].plos, ["PLO1"]);
});

test("SQA scrubber leaves structure intact for the calculation", () => {
  const doc = { outline: "Ayesha Khan", feedback: "", clos: [{ code: "CLO1", description: "d", plos: ["PLO1"] }], plos: [{ code: "PLO1", description: "d" }],
    questions: [], marks: [], weeklyPlan: [], cqi: [], indirectSource: { surveyId: randomUUID(), collectedOn: "2027-01-20" } };
  const { document } = scrubCourseFileText(doc, roster);
  assert.equal(document.outline, "[student]");
  assert.deepEqual(document.indirectSource, doc.indirectSource);
  assert.equal("rubrics" in document, false);
});

// ---- AI claim check ---------------------------------------------------------
const attainment = { studentTarget: 50, cohortTarget: 60, clos: [{ code: "CLO1", percentage: 62.5, directPercentage: 62.5, studentAttainmentPercentage: 75 }], plos: [{ code: "PLO1", percentage: 40 }] };
const review = (...findings) => ({ agents: [{ agent: "attainment", findings, recommendations: [] }] });

test("SQA claim check: tolerance boundary, code spellings and allowed figures", () => {
  assert.equal(checkAgentClaims(review("CLO1 is 63%."), attainment).passed, true, "0.5 points is inside the tolerance");
  assert.equal(checkAgentClaims(review("CLO1 is 63.25%."), attainment).passed, false);
  for (const spelling of ["clo1", "CLO-1", "CLO_1", "CLO 1"]) assert.equal(checkAgentClaims(review(`${spelling} reached 62.5 %.`), attainment).checkedClaims, 1, spelling);
  assert.equal(checkAgentClaims(review("CLO1: 75% of students attained it; target 60%."), attainment).passed, true);
  const two = checkAgentClaims(review("CLO1 and PLO1 average 51%."), attainment);
  assert.equal(two.checkedClaims, 0, "a sentence naming two outcomes is not attributed to either");
  assert.equal(checkAgentClaims(review("PLO7 is weak."), attainment).passed, false);
});

test("SQA claim check tolerates missing or malformed agent output", () => {
  for (const input of [null, undefined, {}, { agents: null }, { agents: [{ agent: "x" }] }, { agents: [{ agent: "x", findings: [null], recommendations: [null, { message: 5 }] }] }])
    assert.deepEqual(checkAgentClaims(input, attainment).passed, true, JSON.stringify(input));
  assert.equal(checkAgentClaims(review("CLO1 is 10%."), null).passed, false, "no calculation means nothing can be confirmed");
});

test("SQA-DEFECT claim check: PEO mentions and numbers over 999% are misread", () => {
  const peo = checkAgentClaims(review("This supports PEO1 over time."), attainment);
  assert.equal(peo.passed, true, "a course file has no PEOs, so naming one is not an unknown course outcome");
  const big = checkAgentClaims(review("CLO1 rose 1000% since last year."), { ...attainment, clos: [{ code: "CLO1", percentage: 0 }] });
  assert.equal(big.passed, false, "1000% must not be read as 0%");
});

// ---- Program routes: tenant and department scope ----------------------------
test("SQA program routes refuse other tenants, other departments and teachers", async () => {
  const { query, client } = await attendanceDatabase();
  const oldQuery = db.query, oldConnect = db.connect;
  db.query = query; db.connect = async () => client;
  const ee = randomUUID(), cs = randomUUID();
  await query(`INSERT INTO organization(id,name) VALUES('org-a','A'),('org-b','B')`);
  await query(`INSERT INTO "user"(id,name) VALUES('owner','O'),('cs-admin','CA'),('ee-teacher','ET'),('b-owner','BO')`);
  await query(`INSERT INTO member(id,"userId","organizationId",role) VALUES('m-owner','owner','org-a','owner'),('m-cs','cs-admin','org-a','department_admin'),('m-t','ee-teacher','org-a','teacher'),('m-b','b-owner','org-b','owner')`);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-a','EE','EE'),($2,'org-a','CS','CS')`, [ee, cs]);
  await query(`INSERT INTO department_admin_assignments(department_id,member_id) VALUES($1,'m-cs')`, [cs]);
  const person = randomUUID();
  await query(`INSERT INTO people(id,organization_id,department_id,person_type,name) VALUES($1,'org-a',$2,'faculty','T')`, [person, ee]);
  await query(`INSERT INTO teachers(id,organization_id,department_id,person_id,user_id) VALUES($1,'org-a',$2,$3,'ee-teacher')`, [randomUUID(), ee, person]);
  const actor = (id, memberId, org, role, obeEnabled = true) => ({ user: { id, role: "user" }, memberships: [{ memberId, organizationId: org, role, obeEnabled }], allMemberships: [{ organizationId: org }] });
  const actors = { owner: actor("owner", "m-owner", "org-a", "owner"), csAdmin: actor("cs-admin", "m-cs", "org-a", "department_admin"),
    teacher: actor("ee-teacher", "m-t", "org-a", "teacher"), foreign: actor("b-owner", "m-b", "org-b", "owner"), noObe: actor("owner", "m-owner", "org-a", "owner", false) };
  let current = actors.owner;
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.actor = current; next(); });
  app.use(createObeGovernanceRouter());
  app.use((error, _req, res, _next) => res.status(500).json({ error: { message: error.message } }));
  const server = app.listen(0, "127.0.0.1"); await new Promise((resolve) => server.once("listening", resolve));
  const call = async (as, path, method = "GET", body) => {
    current = actors[as];
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return response.status;
  };
  try {
    const created = await fetch(`http://127.0.0.1:${server.address().port}/academics/obe/programs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ departmentId: ee, code: "BSEE", name: "BS EE", awardLevel: "Bachelor" }) });
    assert.equal(created.status, 201);
    const program = `/academics/obe/programs/${(await created.json()).id}`;
    const reads = ["students", "surveys", "committee-meetings", "peo-attainment", "sar", "attainment"];
    for (const as of ["foreign", "csAdmin"]) for (const path of reads) assert.equal(await call(as, `${program}/${path}`), 404, `${as} GET ${path}`);
    for (const path of reads) assert.equal(await call("noObe", `${program}/${path}`), 403, `no OBE entitlement GET ${path}`);
    for (const path of ["students", "sar"]) assert.equal(await call("teacher", `${program}/${path}`), 403, `teacher GET ${path}`);
    const surveyBody = { instrument: "alumni", periodLabel: "2027", collectedOn: "2027-01-20", respondents: 1, items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [0, 0, 0, 0, 1] }] };
    assert.equal(await call("teacher", `${program}/surveys`, "POST", surveyBody), 403);
    assert.equal(await call("teacher", `${program}/committee-meetings`, "POST", { committee: "board_of_studies" }), 403);
    assert.equal(await call("foreign", `${program}/surveys`, "POST", surveyBody), 404);
    assert.equal(await call("owner", `${program}/surveys`, "POST", { ...surveyBody, instrument: "course_exit" }), 400);
    assert.equal(await call("owner", `/academics/obe/programs/${randomUUID()}/sar`), 404);
    assert.equal(await call("owner", `/academics/obe/programs/not-a-uuid/sar`) < 500, true, "a malformed id is not a server error");
  } finally {
    server.close(); db.query = oldQuery; db.connect = oldConnect;
  }
});
