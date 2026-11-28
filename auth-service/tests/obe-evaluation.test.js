import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAgentResult, validateEvaluationExpectations, validateEvaluationPayload } from "../src/obe-evaluation.js";

const payload = { workflowType: "course_review", calculationVersion: "obe-attainment-v1", rosterSize: 20, file: { id: "f", revision: 1, state: "approved" }, policy: { id: "p", version: 2 }, accreditationReferences: [], document: { marks: [], marksSummary: { rosterSize: 20, individualRecordsWithheld: true } } };

test("model evaluation cases accept only aggregate student evidence", () => {
  assert.equal(validateEvaluationPayload(payload).rosterSize, 20);
  assert.throws(() => validateEvaluationPayload({ ...payload, document: { ...payload.document, marks: [{ studentId: "s1", score: 5 }] } }), /prohibited student identifier/);
  assert.throws(() => validateEvaluationPayload({ ...payload, document: { ...payload.document, marks: [{ score: 5 }] } }), /empty marks array/);
});

test("approved model expectations produce explainable pass and failure results", () => {
  const expectations = validateEvaluationExpectations({ verificationPassed: true, maxFindings: 1, requiredAgents: ["evidence", "quality_assurance"], requiredEvidenceIds: ["obe-file:f:revision:1"] });
  const result = { verification: { passed: true }, agents: [{ agent: "evidence", status: "completed", findings: [], evidenceIds: ["obe-file:f:revision:1"] }, { agent: "quality_assurance", status: "completed", findings: ["one"], evidenceIds: ["obe-file:f:revision:1"] }] };
  assert.equal(evaluateAgentResult(result, expectations).passed, true);
  const failed = evaluateAgentResult({ ...result, verification: { passed: false } }, expectations);
  assert.equal(failed.passed, false);
  assert.match(failed.failures[0], /Verification outcome/);
});
