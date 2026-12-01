// FR-OBE-AGENT-PRIV-002: free text sent to the AI review carries no personal data.
import test from "node:test";
import assert from "node:assert/strict";
import { createScrubber, scrubCourseFileText } from "../src/obe-privacy.js";
import { minimizeObeEvidenceForAgents } from "../src/obe.js";

const roster = [{ name: "Ayesha Khan", registration_number: "2026-SE-001" }, { name: "Ali", registration_number: "2026-SE-002" }];

test("roster names, registration numbers, emails, CNIC and phones are replaced", () => {
  const { scrubText } = createScrubber(roster);
  assert.equal(scrubText("ayesha khan (2026-SE-001) missed the lab"), "[student] ([student]) missed the lab");
  assert.equal(scrubText("Contact ali@uet.edu.pk or 0300-1234567 / +92 321 7654321"), "Contact [email] or [phone] / [phone]");
  assert.equal(scrubText("CNIC 35202-1234567-1 on file"), "CNIC [id-number] on file");
  assert.equal(scrubText("Ali's re-test"), "[student]'s re-test");
});

test("codes, dates, percentages and words containing a short name stay unchanged", () => {
  const { scrubText } = createScrubber(roster);
  const text = "CLO2 reached 62.5% on 2026-09-01 (week 3); quality of Alignment improved; batch 2022; marks 10/12";
  assert.equal(scrubText(text), text, "\"Ali\" inside \"quality\" and \"Alignment\" is not a whole word");
});

test("only free-text fields of the course file are scrubbed and the count is reported", () => {
  const doc = { outline: "Taught by Dr. X; Ayesha Khan helped.", feedback: "Call 0300 1234567.", clos: [{ code: "CLO1", description: "Explain", plos: ["PLO1"] }], plos: [{ code: "PLO1", description: "Knowledge" }],
    questions: [{ code: "Q1", clo: "CLO1", maximum: 10, text: "Ali's question" }], weeklyPlan: [{ week: 1, topic: "Intro" }], cqi: [{ action: "Mentor 2026-SE-002", owner: "Coordinator", status: "open" }],
    marks: [], studentTarget: 50, cohortTarget: 60, indirectSource: { collectedOn: "2027-01-20" } };
  const { document, redactions } = scrubCourseFileText(doc, roster);
  assert.equal(document.outline, "Taught by Dr. X; [student] helped.");
  assert.equal(document.feedback, "Call [phone].");
  assert.equal(document.questions[0].text, "[student]'s question");
  assert.equal(document.cqi[0].action, "Mentor [student]");
  assert.equal(document.indirectSource.collectedOn, "2027-01-20");
  assert.equal(redactions, 4);
  const evidence = minimizeObeEvidenceForAgents({ ...doc, marks: [{ studentId: "s1", question: "Q1", score: 8 }] }, ["s1"], roster);
  assert.equal(JSON.stringify(evidence).includes("Ayesha"), false);
  assert.equal(evidence.marksSummary.freeTextRedactions, 4);
});
