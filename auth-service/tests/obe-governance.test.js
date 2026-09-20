import test from "node:test";
import assert from "node:assert/strict";
import { aggregateProgramAttainment, validateCourseSpecification, validateCqi, validateEvidence, validateProgramVersion } from "../src/obe-governance.js";

test("program versions require controlled outcomes and curriculum", () => {
  const value = validateProgramVersion({ effectiveFrom: "2026-09-01", source: "Board minutes 12", peos: [{ code: "PEO1", description: "Practice" }], plos: [{ code: "PLO1", description: "Knowledge", domain: "cognitive" }], curriculum: [{ courseCode: "SE312", creditHours: 3 }] });
  assert.equal(value.plos[0].domain, "cognitive");
  assert.throws(() => validateProgramVersion({ ...value, plos: [{ code: "PLO1", description: "A" }, { code: "PLO1", description: "B" }] }), /unique/);
});

test("course specifications reject unknown mappings and invalid taxonomy", () => {
  const specification = { outline: "Approved outline", clos: [{ code: "CLO1", description: "Analyze", domain: "cognitive", taxonomyLevel: "C4", mappings: [{ ploCode: "PLO1", strength: 3 }] }], weeklyPlan: [], assessmentBlueprint: [] };
  assert.equal(validateCourseSpecification(specification, ["PLO1"]).clos[0].taxonomyLevel, "C4");
  assert.throws(() => validateCourseSpecification({ ...specification, clos: [{ ...specification.clos[0], mappings: [{ ploCode: "PLO9", strength: 3 }] }] }, ["PLO1"]), /approved PLO/);
});

test("evidence and CQI require provenance and measurable closure", () => {
  assert.equal(validateEvidence({ evidenceType: "rubric", title: "Final rubric", reference: "DMS-42" }).evidenceType, "rubric");
  assert.throws(() => validateEvidence({ evidenceType: "file", title: "x", reference: "x" }), /valid evidence/);
  assert.equal(validateCqi({ outcomeCode: "CLO2", rootCause: "Weak prerequisite knowledge", action: "Add a diagnostic exercise", successMeasure: "CLO2 improves by 5 percentage points" }).outcomeCode, "CLO2");
});

test("program attainment uses mapping-strength weighted approved contributions", () => {
  const results = aggregateProgramAttainment([{ ploCode: "PLO1", percentage: 80, weight: 3 }, { ploCode: "PLO1", percentage: 50, weight: 1 }], 70);
  assert.equal(results[0].percentage, 72.5);
  assert.equal(results[0].attained, true);
});
