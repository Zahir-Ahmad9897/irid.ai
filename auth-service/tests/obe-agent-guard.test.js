// FR-OBE-AGENT-GUARD-001: AI review percentages must match the calculation.
import test from "node:test";
import assert from "node:assert/strict";
import { checkAgentClaims } from "../src/obe-agent-guard.js";

const attainment = { studentTarget: 50, cohortTarget: 60,
  clos: [{ code: "CLO1", percentage: 62.5, directPercentage: 62.5, indirectPercentage: null }, { code: "CLO2", percentage: 40, directPercentage: 40, indirectPercentage: null }],
  plos: [{ code: "PLO1", percentage: 55, studentAttainmentPercentage: 66.67 }] };
const review = (findings, recommendations = []) => ({ agents: [{ agent: "quality_assurance", findings, recommendations: recommendations.map((message) => ({ message })) }] });

test("matching percentages, targets and student-level figures pass", () => {
  const result = checkAgentClaims(review(["CLO1 attainment is 62.5%, above the 60% cohort target.", "PLO1: 66.7% of students attained it.", "CLO2 is below target."]), attainment);
  assert.deepEqual([result.passed, result.checkedClaims], [true, 2]);
});

test("a wrong percentage or an invented outcome is reported with the sentence", () => {
  const result = checkAgentClaims(review(["CLO2 reached 75% attainment."], ["Strengthen CLO7 practice; PLO1 rose to 90%."]), attainment);
  assert.equal(result.passed, false);
  assert.deepEqual(result.issues.map((i) => i.problem.split(" (")[0]), ["CLO2 75% does not match the calculation", "names CLO7, which this course file does not define", "PLO1 90% does not match the calculation"]);
  assert.equal(result.issues[0].text, "CLO2 reached 75% attainment.");
});

test("sentences naming several outcomes are not guessed at", () => {
  const result = checkAgentClaims(review(["CLO1 and CLO2 average 51%."]), attainment);
  assert.deepEqual([result.passed, result.checkedClaims], [true, 0]);
});
