import test from "node:test";
import assert from "node:assert/strict";
import { courseExitSurveyBody, courseFileChecklist, studentsNeedingFollowUp } from "../src/lib/obeChecklist.js";

const scrutiny = { unassessedClos: [], unmappedClos: [], missingSampleScripts: [], missingSolutions: [] };
const savedFile = { state: "draft", document: { clos: [{ code: "CLO1" }], indirectResults: [] } };

test("checklist counts only required, unfinished steps", () => {
  const start = courseFileChecklist({ data: { file: null, scrutiny: null, attainment: null, obePolicy: null }, governance: {}, dirty: false });
  assert.equal(start.items.find((i) => i.id === "saved").done, false);
  assert.equal(start.remaining, 5, "saved, assessed, mapped, marks, approved");
  const ready = courseFileChecklist({ data: { file: savedFile, scrutiny, attainment: { complete: true }, obePolicy: null }, governance: { courseSpecification: {} }, dirty: false });
  assert.deepEqual(ready.items.filter((i) => !i.done).map((i) => i.id), ["approved"]);
  assert.equal(ready.remaining, 1);
  const dirty = courseFileChecklist({ data: { file: savedFile, scrutiny, attainment: { complete: true }, obePolicy: null }, governance: {}, dirty: true });
  assert.match(dirty.items.find((i) => i.id === "saved").hint, /unsaved/);
});

test("artifacts and indirect results become required only when the policy says so", () => {
  const gaps = { ...scrutiny, missingSampleScripts: [{ assessment: "final", bands: ["worst"] }] };
  const optional = courseFileChecklist({ data: { file: savedFile, scrutiny: gaps, attainment: { complete: true }, obePolicy: { indirectWeight: 0 } }, governance: {}, dirty: false });
  const artifact = optional.items.find((i) => i.id === "artifacts");
  assert.deepEqual([artifact.done, artifact.required, artifact.hint], [false, false, "final: worst"]);
  assert.equal(optional.items.some((i) => i.id === "indirect"), false);
  const strict = courseFileChecklist({ data: { file: savedFile, scrutiny: gaps, attainment: { complete: true }, obePolicy: { indirectWeight: 0.2, requireCourseFileArtifacts: true } }, governance: {}, dirty: false });
  assert.equal(strict.items.find((i) => i.id === "artifacts").required, true);
  assert.equal(strict.items.find((i) => i.id === "indirect").done, false, "CLO1 has no indirect result");
  assert.equal(strict.remaining, 3, "indirect, artifacts, approved");
});

test("follow-up lists assessed students below target, with names and open plans", () => {
  const attainment = { clos: [{ code: "CLO1", students: [
    { studentId: "a", status: "assessed", attained: false, percentage: 40 },
    { studentId: "b", status: "assessed", attained: true, percentage: 90 },
    { studentId: "c", status: "excused", attained: null, percentage: null },
  ] }], plos: [{ code: "PLO1", students: [{ studentId: "a", status: "assessed", attained: false, percentage: 45 }] }] };
  const rows = studentsNeedingFollowUp(attainment, [{ id: "a", name: "Ayesha", registration_number: "S1" }], [{ student_id: "a", outcome_code: "CLO1", state: "planned" }]);
  assert.deepEqual(rows.map((r) => [r.registrationNumber, r.outcomeCode, r.hasOpenPlan]), [["S1", "CLO1", true], ["S1", "PLO1", false]]);
  assert.deepEqual(studentsNeedingFollowUp(null, []), []);
});

test("survey form becomes the API body; empty CLO rows are left out", () => {
  const body = courseExitSurveyBody({ periodLabel: " Fall 2026 ", collectedOn: "2027-01-20", respondents: "3", invited: "", counts: { CLO1: ["", "1", "", "1", "1"], CLO2: ["", "", "", "", ""] } }, ["CLO1", "CLO2"]);
  assert.deepEqual(body, { periodLabel: "Fall 2026", collectedOn: "2027-01-20", respondents: 3, items: [{ outcomeType: "CLO", outcomeCode: "CLO1", counts: [0, 1, 0, 1, 1] }] });
});
