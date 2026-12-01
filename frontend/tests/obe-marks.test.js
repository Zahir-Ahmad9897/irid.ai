import test from "node:test";
import assert from "node:assert/strict";
import { markText, parseMarkInput, parseMarksCsv, programSurveyBody, rubricMaximum, setMark } from "../src/lib/obeMarks.js";

const q = { code: "Q1", maximum: 10 };
const rubricQ = { code: "LAB", maximum: 10, rubric: "R1" };

test("mark cells accept a score or a status code", () => {
  assert.deepEqual(parseMarkInput("7.5", q), { mark: { score: 7.5 } });
  assert.deepEqual(parseMarkInput(" AB ", q), { mark: { status: "absent" } });
  assert.deepEqual(parseMarkInput("ex", q), { mark: { status: "excused" } });
  assert.deepEqual(parseMarkInput("", q), { mark: null }, "blank stays incomplete, never zero");
  assert.match(parseMarkInput("11", q).error, /0–10/);
  assert.match(parseMarkInput("x", q).error, /0–10/);
  assert.match(parseMarkInput("8", rubricQ).error, /rubric-scored/);
  assert.deepEqual(parseMarkInput("wd", rubricQ), { mark: { status: "withdrawn" } });
});

test("marks round-trip to cell text and replace per student/question", () => {
  assert.equal(markText({ score: 4 }), "4");
  assert.equal(markText({ status: "absent" }), "ab");
  assert.equal(markText({ criteria: { A: 2, B: 6 } }), "8");
  let marks = setMark([], "s1", "Q1", { score: 4 });
  marks = setMark(marks, "s1", "Q1", { status: "excused" });
  assert.deepEqual(marks, [{ studentId: "s1", question: "Q1", status: "excused" }]);
  assert.deepEqual(setMark(marks, "s1", "Q1", null), []);
});

test("rubric maximum is the sum of top levels", () => {
  assert.equal(rubricMaximum({ criteria: [{ levels: [{ score: 0 }, { score: 4 }] }, { levels: [{ score: 2 }, { score: 6 }] }] }), 10);
  assert.equal(rubricMaximum(null), 0);
});

test("marks CSV import maps registrations to students and validates rows", () => {
  const students = [{ id: "s1", registration_number: "S1" }, { id: "s2", registration_number: "S2" }];
  const marks = parseMarksCsv("registration,question,score\nS1,Q1,8\nS2,Q1,ab\n", students, [q]);
  assert.deepEqual(marks, [{ studentId: "s1", question: "Q1", score: 8 }, { studentId: "s2", question: "Q1", status: "absent" }]);
  assert.throws(() => parseMarksCsv("registration,question,score\nS9,Q1,8", students, [q]), /line 2/);
  assert.throws(() => parseMarksCsv("registration,question,score\nS1,Q1,99", students, [q]), /line 2: Q1/);
  assert.throws(() => parseMarksCsv("registration,question,score", students, [q]), /header and at least one row/);
});

test("program survey body keeps typed outcomes and leaves out empty ones", () => {
  const body = programSurveyBody({ instrument: "employer", periodLabel: " 2027 ", collectedOn: "2027-03-01", respondents: "4", invited: "", counts: { "PEO:PEO1": ["", "", "1", "2", "1"] } },
    [{ type: "PEO", code: "PEO1" }, { type: "PLO", code: "PLO1" }]);
  assert.deepEqual(body, { instrument: "employer", periodLabel: "2027", collectedOn: "2027-03-01", respondents: 4, items: [{ outcomeType: "PEO", outcomeCode: "PEO1", counts: [0, 0, 1, 2, 1] }] });
});
