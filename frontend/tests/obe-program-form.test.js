import test from "node:test";
import assert from "node:assert/strict";
import { blankRow, cloRowFromTemplate, courseSpecificationPayload, levelsFor, programReportQuery, programVersionPayload, rowsFromLines } from "../src/lib/obeProgramForm.js";
import { assessmentKeys, setArtifact } from "../src/lib/obeCourseFile.js";

test("program-version rows become the API payload; empty rows are ignored", () => {
  const payload = programVersionPayload({ effectiveFrom: "2026-09-01", source: " BoS ", accreditationBody: "PEC", mission: "  Serve.  ",
    peos: [{ code: "PEO1", description: "Practice", ploCodes: ["PLO1"] }, { code: "PEO2", description: "Learning", ploCodes: [] }, blankRow.peo()],
    plos: [{ code: "PLO1", description: "Knowledge", domain: "cognitive", graduateAttribute: "GA1" }, { code: "PLO2", description: "Design", domain: "cognitive", graduateAttribute: "" }, blankRow.plo()],
    curriculum: [{ courseCode: "EE101", creditHours: "3" }, blankRow.curriculum()] });
  assert.deepEqual(payload.peos, [{ code: "PEO1", description: "Practice", ploCodes: ["PLO1"] }, { code: "PEO2", description: "Learning" }]);
  assert.deepEqual(payload.plos, [{ code: "PLO1", description: "Knowledge", domain: "cognitive", graduateAttribute: "GA1" }, { code: "PLO2", description: "Design", domain: "cognitive" }]);
  assert.deepEqual(payload.curriculum, [{ courseCode: "EE101", creditHours: 3 }]);
  assert.deepEqual([payload.mission, payload.source], ["Serve.", "BoS"]);
});

test("a partly filled row names the row and the missing field", () => {
  assert.throws(() => programVersionPayload({ peos: [], plos: [{ code: "PLO1", description: "", domain: "cognitive" }], curriculum: [] }), /PLO row 1: fill in description/);
  assert.throws(() => programVersionPayload({ peos: [], plos: [], curriculum: [{ courseCode: "EE101", creditHours: "" }] }), /Curriculum row 1: fill in credit hours/);
});

test("course specification rows become CLOs with several PLOs, WK, plan and blueprint with WP/EA", () => {
  const spec = courseSpecificationPayload({ outline: " Outline ",
    clos: [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", plos: { PLO1: "3", PLO2: "1" }, knowledgeProfile: ["WK2"] }, blankRow.clo()],
    weeklyPlan: [{ week: "1", topic: "Intro" }, blankRow.week(2)],
    assessmentBlueprint: [
      { code: "Q1", assessmentType: "quiz", clo: "CLO1", maximum: "10", taxonomyLevel: "C2", weight: "0.1", wp: [], ea: [] },
      { code: "CEP", assessmentType: "", clo: "CLO1", maximum: "20", taxonomyLevel: "", weight: "", wp: ["WP1", "WP3"], ea: ["EA1"] }] });
  assert.deepEqual(spec.clos, [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", mappings: [{ ploCode: "PLO1", strength: 3 }, { ploCode: "PLO2", strength: 1 }], teachingMethods: [], knowledgeProfile: ["WK2"] }]);
  assert.deepEqual(spec.weeklyPlan, [{ week: 1, topic: "Intro" }], "a blank week row (number only) is still dropped");
  assert.deepEqual(spec.assessmentBlueprint, [
    { code: "Q1", clo: "CLO1", maximum: 10, assessmentType: "quiz", taxonomyLevel: "C2", weight: 0.1 },
    { code: "CEP", clo: "CLO1", maximum: 20, complexProblem: { wp: ["WP1", "WP3"], ea: ["EA1"] } }]);
  assert.equal(spec.outline, "Outline");
  assert.throws(() => courseSpecificationPayload({ outline: "x", clos: [{ ...blankRow.clo(), code: "CLO1", description: "Explain" }], weeklyPlan: [], assessmentBlueprint: [] }), /CLO row 1: tick at least one PLO/);
});

test("Deep Learning template CLO lines become weighted PLO rows", () => {
  assert.deepEqual(cloRowFromTemplate({ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", ploCode: "PLO1", strength: "3" }),
    { code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", plos: { PLO1: "3" }, knowledgeProfile: [] });
});

test("taxonomy levels per domain and template lines to rows", () => {
  assert.deepEqual([levelsFor("cognitive").length, levelsFor("psychomotor").at(-1), levelsFor("affective").at(-1)], [6, "P7", "A5"]);
  assert.deepEqual(rowsFromLines("CLO1 | Explain | cognitive | C2 | PLO1 | 3\n\n", ["code", "description", "domain", "taxonomyLevel", "ploCode", "strength"]),
    [{ code: "CLO1", description: "Explain", domain: "cognitive", taxonomyLevel: "C2", ploCode: "PLO1", strength: "3" }]);
});

test("program report query omits empty filters", () => {
  assert.equal(programReportQuery({ programVersionId: "v1", intakeYear: "", target: 60, studentTarget: " " }), "?programVersionId=v1&target=60");
  assert.equal(programReportQuery({}), "");
});

test("course-file artifact slots: one evidence per assessment band, cleared when unlinked", () => {
  assert.deepEqual(assessmentKeys({ questions: [{ code: "Q1", assessmentType: "mid" }, { code: "Q2", assessmentType: "mid" }, { code: "Q3" }] }), ["mid", "Q3"]);
  let list = setArtifact([], { assessment: "mid", band: "best" }, "e1");
  list = setArtifact(list, { assessment: "mid", band: "best" }, "e2");
  assert.deepEqual(setArtifact(list, { assessment: "mid", band: "best" }, ""), []);
});
