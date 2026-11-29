// HEC/PEC-informed OBE calculation and governance rules. These encode
// engineering interpretations of public PEC evaluator guidance (student- and
// cohort-level PLO evidence, one learning domain per CLO, CQI traceability);
// they are not a certification of compliance.
import test from "node:test";
import assert from "node:assert/strict";
import { calculateAttainment, minimizeObeEvidenceForAgents, validateObe } from "../src/obe.js";
import { validateCourseSpecification, validateProgramVersion, validateCqi } from "../src/obe-governance.js";

const doc = {
  outline: "Approved outline",
  feedback: "",
  plos: [{ code: "PLO1", description: "Knowledge" }, { code: "PLO2", description: "Analysis" }],
  clos: [
    { code: "CLO1", description: "Explain", mappings: [{ ploCode: "PLO1", strength: 3 }] },
    { code: "CLO2", description: "Analyze", mappings: [{ ploCode: "PLO1", strength: 1 }, { ploCode: "PLO2", strength: 3 }] },
  ],
  questions: [
    { code: "Q1", clo: "CLO1", maximum: 10 },
    { code: "Q2", clo: "CLO1", maximum: 10 },
    { code: "Q3", clo: "CLO2", maximum: 10 },
  ],
  marks: [],
  weeklyPlan: [],
  cqi: [],
  studentTarget: 50,
  cohortTarget: 60,
};
const mark = (studentId, question, score, status) => (status ? { studentId, question, status } : { studentId, question, score });

test("OBE-01 excused marks are excluded from the student's maximum, not scored as zero", () => {
  const result = calculateAttainment({ ...doc, marks: [mark("s1", "Q1", 8), mark("s1", "Q2", null, "excused"), mark("s1", "Q3", 6)] }, ["s1"]);
  const student = result.clos[0].students[0];
  assert.equal(student.percentage, 80, "8/10 on the only non-excused question");
  assert.equal(student.attained, true);
});

test("OBE-01 a student excused from every question of a CLO is not counted in that CLO's cohort", () => {
  const marks = [
    mark("s1", "Q1", null, "excused"), mark("s1", "Q2", null, "excused"), mark("s1", "Q3", 9),
    mark("s2", "Q1", 9), mark("s2", "Q2", 9), mark("s2", "Q3", 9),
  ];
  const clo = calculateAttainment({ ...doc, marks }, ["s1", "s2"]).clos[0];
  assert.equal(clo.directPercentage, 100);
  assert.equal(clo.assessedStudents, 1);
  assert.equal(clo.students[0].status, "excused");
});

test("OBE-01 a withdrawn student is excluded from the cohort instead of blocking attainment forever", () => {
  const marks = [
    mark("s1", "Q1", null, "withdrawn"),
    mark("s2", "Q1", 9), mark("s2", "Q2", 9), mark("s2", "Q3", 2),
  ];
  const result = calculateAttainment({ ...doc, marks }, ["s1", "s2"]);
  assert.equal(result.complete, true, "withdrawal must not leave the course incomplete");
  assert.equal(result.clos[0].directPercentage, 100);
  assert.equal(result.clos[1].directPercentage, 0);
  assert.equal(result.clos[0].rosterSize, 2);
  assert.equal(result.clos[0].assessedStudents, 1);
  assert.equal(result.clos[0].students[0].status, "withdrawn");
});

test("OBE-01 absent still counts as zero and incomplete still blocks", () => {
  const absent = calculateAttainment({ ...doc, marks: [mark("s1", "Q1", null, "absent"), mark("s1", "Q2", 10), mark("s1", "Q3", 10)] }, ["s1"]);
  assert.equal(absent.clos[0].students[0].percentage, 50);
  const incomplete = calculateAttainment({ ...doc, marks: [mark("s1", "Q1", null, "incomplete"), mark("s1", "Q2", 10), mark("s1", "Q3", 10)] }, ["s1"]);
  assert.equal(incomplete.clos[0].percentage, null);
  assert.equal(incomplete.complete, false);
});

test("OBE-02 PLO attainment is reported per student as well as per cohort", () => {
  const marks = [
    mark("s1", "Q1", 9), mark("s1", "Q2", 9), mark("s1", "Q3", 2),
    mark("s2", "Q1", 2), mark("s2", "Q2", 2), mark("s2", "Q3", 9),
  ];
  const plo1 = calculateAttainment({ ...doc, marks }, ["s1", "s2"]).plos[0];
  // s1: (90*3 + 20*1)/4 = 72.5 -> attained; s2: (20*3 + 90*1)/4 = 37.5 -> not attained
  assert.deepEqual(plo1.students.map((s) => [s.studentId, s.percentage, s.attained]), [["s1", 72.5, true], ["s2", 37.5, false]]);
  assert.equal(plo1.attainedStudents, 1);
  assert.equal(plo1.assessedStudents, 2);
  assert.equal(plo1.studentAttainmentPercentage, 50);
});

test("OBE-02 agent evidence withholds per-student PLO results too", () => {
  const marks = [mark("s1", "Q1", 9), mark("s1", "Q2", 9), mark("s1", "Q3", 9)];
  const evidence = minimizeObeEvidenceForAgents({ ...doc, marks }, ["s1"]);
  assert.equal("students" in evidence.attainment.plos[0], false);
  assert.equal(JSON.stringify(evidence).includes("s1"), false);
});

test("OBE-03 the policy's equal mapping method is applied instead of being ignored", () => {
  const marks = [mark("s1", "Q1", 10), mark("s1", "Q2", 10), mark("s1", "Q3", 0)];
  const base = { ...doc, marks, calculationPolicy: { directWeight: 1, indirectWeight: 0 } };
  // CLO1 cohort 100, CLO2 cohort 0. PLO1 strengths 3 and 1.
  assert.equal(calculateAttainment({ ...base, calculationPolicy: { ...base.calculationPolicy, mappingMethod: "strength_weighted" } }, ["s1"]).plos[0].percentage, 75);
  const equal = calculateAttainment({ ...base, calculationPolicy: { ...base.calculationPolicy, mappingMethod: "equal" } }, ["s1"]);
  assert.equal(equal.plos[0].percentage, 50);
  assert.equal(equal.mappingMethod, "equal");
  assert.throws(() => validateObe({ ...base, calculationPolicy: { ...base.calculationPolicy, mappingMethod: "max" } }), /mapping method/);
});

test("OBE-04 a CLO cannot map to the same PLO twice", () => {
  const duplicated = { ...doc, clos: [{ ...doc.clos[0], mappings: [{ ploCode: "PLO1", strength: 3 }, { ploCode: "PLO1", strength: 2 }] }, doc.clos[1]] };
  assert.throws(() => validateObe(duplicated), /duplicate PLO/);
  const spec = { outline: "Outline", clos: [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", mappings: [{ ploCode: "PLO1", strength: 3 }, { ploCode: "PLO1", strength: 1 }] }] };
  assert.throws(() => validateCourseSpecification(spec, ["PLO1"]), /same PLO/);
});

test("OBE-05 a CLO's taxonomy level must belong to its declared learning domain", () => {
  const clo = { code: "CLO1", description: "Perform", domain: "cognitive", taxonomyLevel: "P3", mappings: [{ ploCode: "PLO1", strength: 3 }] };
  assert.throws(() => validateCourseSpecification({ outline: "Outline", clos: [clo] }, ["PLO1"]), /domain/);
  // Simpson's psychomotor taxonomy (P1-P7) is used by many PEC-accredited programs.
  assert.equal(validateCourseSpecification({ outline: "Outline", clos: [{ ...clo, domain: "psychomotor", taxonomyLevel: "P7" }] }, ["PLO1"]).clos[0].taxonomyLevel, "P7");
});

test("OBE-05 course-file and governance layers share one taxonomy", () => {
  const withLevel = (taxonomyLevel) => ({ ...doc, questions: [{ ...doc.questions[0], taxonomyLevel }, ...doc.questions.slice(1)] });
  assert.throws(() => validateObe(withLevel("A6")), /taxonomy/i, "the affective domain has five levels");
  assert.equal(validateObe(withLevel("P7")).questions[0].taxonomyLevel, "P7");
});

test("OBE-05 an invalid PLO domain is rejected rather than silently coerced", () => {
  const version = { effectiveFrom: "2026-09-01", source: "Board of Studies minutes 12", peos: [{ code: "PEO1", description: "Practice" }], plos: [{ code: "PLO1", description: "Knowledge", domain: "cognitve" }] };
  assert.throws(() => validateProgramVersion(version), /domain/);
  assert.equal(validateProgramVersion({ ...version, plos: [{ code: "PLO1", description: "Knowledge" }] }).plos[0].domain, "cognitive");
});

test("OBE-06 a course specification's weekly plan and assessment blueprint are validated before approval", () => {
  const spec = { outline: "Outline", clos: [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", mappings: [{ ploCode: "PLO1", strength: 3 }] }], weeklyPlan: [{ week: 1, topic: "Intro" }], assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 10, taxonomyLevel: "C2" }] };
  assert.equal(validateCourseSpecification(spec, ["PLO1"]).assessmentBlueprint.length, 1);
  assert.throws(() => validateCourseSpecification({ ...spec, weeklyPlan: [{ week: 1, topic: "A" }, { week: 1, topic: "B" }] }, ["PLO1"]), /Weekly/);
  assert.throws(() => validateCourseSpecification({ ...spec, assessmentBlueprint: [{ code: "Q1", clo: "CLO9", maximum: 10 }] }, ["PLO1"]), /blueprint/);
  assert.throws(() => validateCourseSpecification({ ...spec, assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 0 }] }, ["PLO1"]), /blueprint/);
  assert.throws(() => validateCourseSpecification({ ...spec, assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 5 }, { code: "Q1", clo: "CLO1", maximum: 5 }] }, ["PLO1"]), /blueprint/);
});

test("OBE-07 CQI due dates must be real calendar dates", () => {
  const cqi = { outcomeCode: "CLO2", rootCause: "Weak prerequisite", action: "Diagnostic exercise", successMeasure: "+5 points" };
  assert.equal(validateCqi({ ...cqi, dueOn: "2026-12-15" }).dueOn, "2026-12-15");
  assert.throws(() => validateCqi({ ...cqi, dueOn: "next week" }), /due date/);
  assert.throws(() => validateCqi({ ...cqi, dueOn: "2026-02-30" }), /due date/);
  assert.throws(() => validateCqi({ ...cqi, evidenceIds: ["not-a-uuid"] }), /evidence/);
});
