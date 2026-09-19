import test from "node:test";
import assert from "node:assert/strict";
import { decideWorkflow, runObeAgents } from "../src/obe-agents.js";

const document = {
  outline: "Approved outline",
  feedback: "",
  plos: [{ code: "P1", description: "Engineering analysis" }],
  clos: [{ code: "C1", description: "Analyze", plos: ["P1"] }],
  questions: [{ code: "Q1", clo: "C1", maximum: 10, text: "Analyze" }],
  marks: [{ studentId: "s1", question: "Q1", score: 4 }],
  weeklyPlan: [],
  cqi: [],
  studentTarget: 50,
  cohortTarget: 60,
};
const input = {
  document,
  roster: [{ id: "s1", name: "Student" }],
  file: { id: "f1", revision: 2, state: "approved" },
  policy: { id: "p1", version: 3 },
  workflowType: "accreditation_review",
};

test("specialists use deterministic evidence and flag weak attainment", () => {
  const result = runObeAgents(input);
  assert.equal(result.agents[0].facts.sourceRevision, 2);
  assert.equal(result.agents[1].passed, true);
  assert.equal(result.agents[2].recommendations[0].code, "IMPROVE_C1");
  assert.equal(result.agents[3].readiness, "ready_for_human_review");
  assert.equal(result.summary.requiresHumanApproval, true);
});

test("accreditation agent never certifies incomplete or draft evidence", () => {
  const result = runObeAgents({
    ...input,
    file: { ...input.file, state: "draft" },
    document: { ...document, marks: [] },
  });
  assert.equal(result.agents[1].passed, false);
  assert.equal(result.agents[3].readiness, "evidence_gap");
  assert.match(result.agents[3].note, /not HEC or PEC certification/);
});

test("workflow decisions require one human decision and a reason", () => {
  assert.equal(decideWorkflow("awaiting_review", "approve", "Verified"), "approved");
  assert.equal(decideWorkflow("awaiting_review", "reject", "Missing minutes"), "rejected");
  assert.throws(() => decideWorkflow("approved", "reject", "Changed mind"), /already reviewed/);
  assert.throws(() => decideWorkflow("awaiting_review", "approve", ""), /reason/);
});
