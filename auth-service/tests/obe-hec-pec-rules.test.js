// HEC/PEC-informed OBE calculation and governance rules. These encode
// engineering interpretations of public PEC evaluator guidance (student- and
// cohort-level PLO evidence, one learning domain per CLO, CQI traceability);
// they are not a certification of compliance.
import test from "node:test";
import assert from "node:assert/strict";
import { calculateAttainment, minimizeObeEvidenceForAgents, scrutinize, validateObe } from "../src/obe.js";
import { aggregateStudentProgramAttainment, analyzeProgramCoverage, peoAttainment, surveyOutcomePercentages, validateCommitteeMeeting, validateCourseSpecification, validateProgramVersion, validateCqi, validateRemediation, validateRemediationTransition, validateSurvey } from "../src/obe-governance.js";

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

test("OBE-11 a question below its CLO's taxonomy level or in another domain is not CLO evidence", () => {
  const leveled = { ...doc, clos: [{ ...doc.clos[0], taxonomyLevel: "C5" }, doc.clos[1]] };
  const withQ1 = (taxonomyLevel) => ({ ...leveled, questions: [{ ...doc.questions[0], taxonomyLevel }, ...doc.questions.slice(1)] });
  assert.throws(() => validateObe(withQ1("C1")), /Q1 level C1 is below its CLO level C5/);
  assert.throws(() => validateObe(withQ1("P5")), /not in the domain/);
  assert.equal(validateObe(withQ1("C5")).questions[0].taxonomyLevel, "C5");
  assert.equal(validateObe(withQ1("C6")).questions[0].taxonomyLevel, "C6", "a higher level still evidences the CLO");
  assert.equal(validateObe(withQ1(undefined)).questions.length, 3, "undeclared levels are not guessed");
  const spec = { outline: "Outline", clos: [{ code: "CLO1", description: "Evaluate", domain: "cognitive", taxonomyLevel: "C5", mappings: [{ ploCode: "PLO1", strength: 3 }] }], assessmentBlueprint: [{ code: "Q1", clo: "CLO1", maximum: 10, taxonomyLevel: "C2" }] };
  assert.throws(() => validateCourseSpecification(spec, ["PLO1"]), /Q1 level C2 is below/);
});

test("OBE-12 rubric-scored questions: levels per criterion, derived score, required for psychomotor CLOs", () => {
  const rubric = { code: "LAB", title: "Lab performance", criteria: [
    { code: "SETUP", description: "Sets up apparatus", levels: [{ score: 0, descriptor: "Unable" }, { score: 2, descriptor: "With help" }, { score: 4, descriptor: "Independently" }] },
    { code: "SAFETY", description: "Follows safety", levels: [{ score: 0, descriptor: "Unsafe" }, { score: 6, descriptor: "Safe" }] },
  ] };
  const lab = { ...doc, rubrics: [rubric], clos: [{ ...doc.clos[0], domain: "psychomotor" }, doc.clos[1]], questions: [{ code: "Q1", clo: "CLO1", maximum: 10, rubric: "LAB" }, doc.questions[2]] };
  const marks = [{ studentId: "s1", question: "Q1", criteria: { SETUP: 2, SAFETY: 6 } }, mark("s1", "Q3", 5)];
  assert.equal(calculateAttainment({ ...lab, marks }, ["s1"]).clos[0].students[0].percentage, 80, "(2+6)/10");
  assert.throws(() => validateObe({ ...lab, marks: [{ studentId: "s1", question: "Q1", criteria: { SETUP: 3, SAFETY: 6 } }] }), /mark/, "3 is not a level");
  assert.throws(() => validateObe({ ...lab, marks: [{ studentId: "s1", question: "Q1", criteria: { SETUP: 2 } }] }), /mark/, "every criterion is scored");
  assert.throws(() => validateObe({ ...lab, marks: [{ studentId: "s1", question: "Q1", criteria: { SETUP: 2, SAFETY: 6 }, score: 9 }] }), /mark/, "score must agree");
  assert.throws(() => validateObe({ ...lab, marks: [{ studentId: "s1", question: "Q1", score: 8 }] }), /mark/, "rubric questions need criteria");
  assert.throws(() => validateObe({ ...lab, questions: [{ code: "Q1", clo: "CLO1", maximum: 12, rubric: "LAB" }] }), /highest total/);
  assert.throws(() => validateObe({ ...lab, questions: [{ code: "Q1", clo: "CLO1", maximum: 10 }] }), /psychomotor CLO and must be scored with a rubric/);
  assert.throws(() => validateObe({ ...lab, questions: [{ code: "Q1", clo: "CLO1", maximum: 10, rubric: "NONE" }] }), /unknown rubric/);
});

test("OBE-13 course files list sample scripts and solutions per assessment; scrutiny reports gaps", () => {
  const ev = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const typed = { ...doc, questions: [{ ...doc.questions[0], assessmentType: "mid" }, { ...doc.questions[1], assessmentType: "mid" }, { ...doc.questions[2], assessmentType: "final" }] };
  const complete = { ...typed, sampleScripts: ["best", "average", "worst"].flatMap((band, i) => [{ assessment: "mid", band, evidenceId: ev(i) }, { assessment: "final", band, evidenceId: ev(i + 3) }]), solutions: [{ assessment: "mid", evidenceId: ev(7) }, { assessment: "final", evidenceId: ev(8) }] };
  assert.deepEqual(scrutinize(complete).missingSampleScripts, []);
  assert.deepEqual(scrutinize(complete).missingSolutions, []);
  const partial = { ...typed, sampleScripts: [{ assessment: "mid", band: "best", evidenceId: ev(1) }] };
  assert.deepEqual(scrutinize(partial).missingSampleScripts, [{ assessment: "mid", bands: ["average", "worst"] }, { assessment: "final", bands: ["best", "average", "worst"] }]);
  assert.deepEqual(scrutinize(partial).missingSolutions, ["mid", "final"]);
  assert.throws(() => validateObe({ ...typed, sampleScripts: [{ assessment: "quiz", band: "best", evidenceId: ev(1) }] }), /Sample scripts/);
  assert.throws(() => validateObe({ ...typed, sampleScripts: [{ assessment: "mid", band: "median", evidenceId: ev(1) }] }), /Sample scripts/);
  assert.throws(() => validateObe({ ...typed, sampleScripts: [{ assessment: "mid", band: "best", evidenceId: ev(1) }, { assessment: "mid", band: "best", evidenceId: ev(2) }] }), /duplicates/);
  assert.throws(() => validateObe({ ...typed, solutions: [{ assessment: "mid", evidenceId: "DMS-1" }] }), /Solutions/);
});

test("OBE-14 complex engineering problems need WP1 plus another WP; knowledge profile uses WK1-WK8", () => {
  const withQ = (complexProblem) => ({ ...doc, questions: [{ ...doc.questions[0], complexProblem }, ...doc.questions.slice(1)] });
  assert.equal(validateObe(withQ({ wp: ["WP3", "WP1"], ea: ["EA2"] })).questions[0].complexProblem.wp[0], "WP3", "the document is stored as given");
  assert.throws(() => validateObe(withQ({ wp: ["WP2", "WP3"] })), /WP1 and at least one/);
  assert.throws(() => validateObe(withQ({ wp: ["WP1"] })), /WP1 and at least one/);
  assert.throws(() => validateObe(withQ({ wp: ["WP1", "WP8"] })), /WP1-WP7/);
  assert.throws(() => validateObe(withQ({ wp: ["WP1", "WP2"], ea: ["EA6"] })), /EA1-EA5/);
  assert.throws(() => validateObe({ ...doc, clos: [{ ...doc.clos[0], knowledgeProfile: ["WK9"] }, doc.clos[1]] }), /WK1-WK8/);
  const spec = { outline: "Outline", clos: [{ code: "CLO1", description: "Design", domain: "cognitive", taxonomyLevel: "C6", knowledgeProfile: ["WK5", "WK2"], mappings: [{ ploCode: "PLO1", strength: 3 }] }],
    assessmentBlueprint: [{ code: "CEP", clo: "CLO1", maximum: 20, taxonomyLevel: "C6", complexProblem: { wp: ["WP1", "WP4"], ea: ["EA1"] } }] };
  const validated = validateCourseSpecification(spec, ["PLO1"]);
  assert.deepEqual(validated.clos[0].knowledgeProfile, ["WK2", "WK5"]);
  assert.deepEqual(validated.assessmentBlueprint[0].complexProblem, { wp: ["WP1", "WP4"], ea: ["EA1"] });
});

const pecVersion = () => ({
  effectiveFrom: "2026-09-01", source: "Board of Studies minutes 14", accreditationBody: "PEC", mission: "Produce engineers who serve industry and society.",
  plos: Array.from({ length: 12 }, (_, i) => ({ code: `PLO${i + 1}`, description: `Attribute ${i + 1}`, graduateAttribute: `GA${i + 1}` })),
  peos: [{ code: "PEO1", description: "Practice", ploCodes: ["PLO1", "PLO3"] }, { code: "PEO2", description: "Lifelong learning", ploCodes: ["PLO12"] }],
});

test("OBE-15 PEC program versions map PLOs to all 12 graduate attributes and PEOs to PLOs under a mission", () => {
  assert.equal(validateProgramVersion(pecVersion()).peos[0].ploCodes.length, 2);
  const v = pecVersion();
  assert.throws(() => validateProgramVersion({ ...v, plos: v.plos.map((plo, i) => (i === 4 ? { ...plo, graduateAttribute: undefined } : plo)) }), /missing for PLO5/);
  assert.throws(() => validateProgramVersion({ ...v, plos: v.plos.map((plo, i) => (i === 4 ? { ...plo, graduateAttribute: "GA4" } : plo)) }), /missing GA5/);
  assert.throws(() => validateProgramVersion({ ...v, mission: "" }), /mission/);
  assert.throws(() => validateProgramVersion({ ...v, peos: [{ code: "PEO1", description: "Practice" }] }), /every PEO.*PEO1/);
  assert.throws(() => validateProgramVersion({ ...v, peos: [{ code: "PEO1", description: "Practice", ploCodes: ["PLO99"] }] }), /distinct PLOs/);
  assert.throws(() => validateProgramVersion({ ...v, plos: [{ ...v.plos[0], graduateAttribute: "GA13" }] }), /GA1-GA12/);
  // HEC/other programs keep these optional.
  const hec = validateProgramVersion({ effectiveFrom: "2026-09-01", source: "BoS", accreditationBody: "HEC", peos: [{ code: "PEO1", description: "x" }], plos: [{ code: "PLO1", description: "y" }] });
  assert.equal(hec.mission, null);
});

test("OBE-16 program coverage reports PLO assessment depth, graduate attributes, PEO links, WK and complex problems", () => {
  const version = validateProgramVersion(pecVersion());
  const spec = (courseCode, cloMaps, extra = {}) => ({ courseCode, specification: { clos: [{ code: "CLO1", mappings: cloMaps.map((ploCode) => ({ ploCode, strength: 3 })), knowledgeProfile: extra.wk }], assessmentBlueprint: extra.assessed === false ? [] : [{ code: "Q1", clo: "CLO1", maximum: 10, ...(extra.cep ? { complexProblem: extra.cep } : {}) }] } });
  const coverage = analyzeProgramCoverage(version, [
    spec("EE101", ["PLO1"], { wk: ["WK1", "WK2"] }),
    spec("EE201", ["PLO1", "PLO2"], { cep: { wp: ["WP1", "WP3"], ea: ["EA1"] } }),
    spec("EE301", ["PLO3"], { assessed: false }),
  ], { minCourses: 2 });
  const plo1 = coverage.plos.find((plo) => plo.code === "PLO1");
  assert.deepEqual([plo1.mappedBy, plo1.assessedBy, plo1.belowMinimum], [["EE101", "EE201"], ["EE101", "EE201"], false]);
  assert.deepEqual(coverage.plos.find((plo) => plo.code === "PLO3").assessedBy, [], "mapped but never assessed");
  assert.ok(coverage.plosBelowMinimum.includes("PLO3"));
  assert.deepEqual(coverage.graduateAttributesMissing, []);
  assert.deepEqual(coverage.plosWithoutPeo.includes("PLO1"), false);
  assert.ok(coverage.plosWithoutPeo.includes("PLO2"));
  assert.deepEqual(coverage.knowledgeProfileMissing, ["WK3", "WK4", "WK5", "WK6", "WK7", "WK8"]);
  assert.deepEqual(coverage.complexProblems, [{ courseCode: "EE201", item: "Q1", wp: ["WP1", "WP3"], ea: ["EA1"] }]);
  assert.deepEqual(coverage.problemAttributesMissing, ["WP2", "WP4", "WP5", "WP6", "WP7"]);
  assert.throws(() => analyzeProgramCoverage(version, [], { minCourses: 0 }), /Minimum courses/);
});

test("OBE-17 program PLO attainment is computed per student, credit-hour weighted, and filterable by batch", () => {
  const course = (courseCode, rows, strength = 3) => ({ courseCode, mappingMethod: "strength_weighted", plos: [{ code: "PLO1", contributions: [{ cloCode: "CLO1", strength }], students: rows.map(([studentId, percentage]) => ({ studentId, status: percentage === null ? "excused" : "assessed", percentage })) }] });
  const courses = [course("EE101", [["s1", 40], ["s2", 90], ["s3", null]]), course("EE201", [["s1", 70], ["s2", 30], ["s3", 80]])];
  // EE101 3 credits, EE201 1 credit, same mapping strength.
  const result = aggregateStudentProgramAttainment(courses, { studentTarget: 50, cohortTarget: 60, creditHours: new Map([["EE101", 3], ["EE201", 1]]) });
  const s1 = result.students.find((s) => s.studentId === "s1").plos[0];
  assert.equal(s1.percentage, (40 * 3 + 70 * 1) / 4, "47.5: the 3-credit course dominates");
  assert.equal(s1.attained, false);
  assert.equal(result.students.find((s) => s.studentId === "s2").plos[0].percentage, 75);
  assert.equal(result.students.find((s) => s.studentId === "s3").plos[0].percentage, 80, "excused course rows are skipped, not zero");
  assert.deepEqual([result.plos[0].assessedStudents, result.plos[0].attainedStudents], [3, 2]);
  assert.equal(result.plos[0].attained, true, "2/3 = 66.7% >= 60");
  const batch = aggregateStudentProgramAttainment(courses, { studentTarget: 50, cohortTarget: 60, creditHours: new Map([["EE101", 3], ["EE201", 1]]), students: new Set(["s1"]) });
  assert.deepEqual(batch.students.map((s) => s.studentId), ["s1"]);
  assert.equal(batch.plos[0].attained, false);
  assert.deepEqual(aggregateStudentProgramAttainment(courses, { studentTarget: 50, cohortTarget: 60 }).unweightedCourses, ["EE101", "EE201"], "missing curriculum credits are reported");
  assert.throws(() => aggregateStudentProgramAttainment(courses, { studentTarget: 120, cohortTarget: 60 }), /Student target/);
});

test("OBE-18 surveys store aggregated Likert counts and derive outcome percentages", () => {
  const plos = new Set(["PLO1"]), peos = new Set(["PEO1"]);
  const allowed = (type) => (type === "PLO" ? plos : type === "PEO" ? peos : new Set(["CLO1"]));
  const survey = validateSurvey({ instrument: "employer", periodLabel: "2026", collectedOn: "2026-06-30", respondents: 10, invited: 40,
    items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [1, 1, 2, 4, 2] }, { outcomeType: "PLO", outcomeCode: "PLO1", counts: [0, 0, 5, 5, 0] }] }, allowed);
  assert.deepEqual(surveyOutcomePercentages(survey).map((x) => [x.outcomeCode, x.percentage]), [["PEO1", 60], ["PLO1", 50]], "agree (4) or strongly agree (5)");
  assert.equal(surveyOutcomePercentages({ ...survey, agreeThreshold: 3 })[1].percentage, 100);
  assert.throws(() => validateSurvey({ ...survey, items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 0, 0, 1, 0] }] }, allowed), /PLO\/PEO/, "employers rate PLOs/PEOs, not CLOs");
  assert.throws(() => validateSurvey({ ...survey, items: [{ outcomeType: "PLO", outcomeCode: "PLO1", counts: [5, 5, 5, 0, 0] }] }, allowed), /totalling/, "more responses than respondents");
  assert.throws(() => validateSurvey({ ...survey, items: [{ outcomeType: "PLO", outcomeCode: "PLO1", counts: [1, 2, 3] }] }, allowed), /five/);
  assert.throws(() => validateSurvey({ ...survey, invited: 5 }, allowed), /Invited/);
  assert.throws(() => validateSurvey({ ...survey, instrument: "course_exit" }, allowed), /CLO/);
});

test("OBE-19 student remediation follows planned -> in_progress -> attained/not_attained with a re-assessment", () => {
  assert.equal(validateRemediation({ studentId: "00000000-0000-4000-8000-000000000001", outcomeCode: "CLO2", plan: "Extra tutorial and re-test" }).dueOn, null);
  assert.throws(() => validateRemediation({ studentId: "s1", outcomeCode: "CLO2", plan: "Extra tutorial" }), /student/);
  assert.throws(() => validateRemediation({ studentId: "00000000-0000-4000-8000-000000000001", outcomeCode: "CLO2", plan: "Extra", dueOn: "2026-02-30" }), /due date/);
  assert.equal(validateRemediationTransition("planned", { state: "in_progress" }).state, "in_progress");
  assert.throws(() => validateRemediationTransition("planned", { state: "attained", reassessedPercentage: 70, outcomeNote: "Re-test passed" }), /transition/);
  assert.throws(() => validateRemediationTransition("in_progress", { state: "attained" }), /re-assessed/);
  assert.equal(validateRemediationTransition("in_progress", { state: "attained", reassessedPercentage: 70, outcomeNote: "Re-test passed" }).reassessedPercentage, 70);
  assert.throws(() => validateRemediationTransition("attained", { state: "in_progress" }), /transition/, "closed records stay closed");
});

test("OBE-20 committee meetings: IAB needs an industry member; decisions trace to program outcomes and CQI", () => {
  const context = { outcomeCodes: new Set(["PEO1", "PLO1"]), cqiIds: new Set(["00000000-0000-4000-8000-000000000009"]) };
  const meeting = { committee: "industrial_advisory_board", heldOn: "2026-05-10", membersPresent: 8, externalMembersPresent: 3, agenda: "Review PEOs", decisions: [{ decision: "Add a cloud module", outcomeCodes: ["PEO1"], cqiActionId: "00000000-0000-4000-8000-000000000009" }] };
  assert.equal(validateCommitteeMeeting(meeting, context).decisions[0].cqiActionId, "00000000-0000-4000-8000-000000000009");
  assert.throws(() => validateCommitteeMeeting({ ...meeting, externalMembersPresent: 0 }, context), /industry/);
  assert.throws(() => validateCommitteeMeeting({ ...meeting, externalMembersPresent: 9 }, context), /cannot exceed/);
  assert.throws(() => validateCommitteeMeeting({ ...meeting, decisions: [{ decision: "x", outcomeCodes: ["PLO9"] }] }, context), /PEOs or PLOs/);
  assert.throws(() => validateCommitteeMeeting({ ...meeting, decisions: [{ decision: "x", cqiActionId: "00000000-0000-4000-8000-000000000001" }] }, context), /CQI/);
  assert.equal(validateCommitteeMeeting({ ...meeting, committee: "board_of_studies", externalMembersPresent: 0 }, context).committee, "board_of_studies");
});

test("OBE-21 PEO attainment reports mapped-PLO direct evidence beside the latest alumni/employer survey", () => {
  const peos = [{ code: "PEO1", ploCodes: ["PLO1", "PLO2"] }, { code: "PEO2", ploCodes: ["PLO3"] }];
  const plos = [{ code: "PLO1", studentAttainmentPercentage: 80 }, { code: "PLO2", studentAttainmentPercentage: 60 }];
  const surveys = [
    { instrument: "alumni", periodLabel: "2025", collectedOn: "2025-06-01", agreeThreshold: 4, items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [0, 0, 0, 0, 4] }] },
    { instrument: "alumni", periodLabel: "2026", collectedOn: "2026-06-01", agreeThreshold: 4, items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [2, 0, 0, 1, 1] }] },
  ];
  const [peo1, peo2] = peoAttainment(peos, plos, surveys);
  assert.equal(peo1.directFromPlos, 70);
  assert.deepEqual(peo1.indirect.alumni, { percentage: 50, responses: 4, period: "2026" }, "latest survey wins");
  assert.equal(peo1.indirect.employer, null);
  assert.deepEqual([peo2.directFromPlos, peo2.plosWithoutResults], [null, ["PLO3"]]);
});
