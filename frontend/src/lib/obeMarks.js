// OBE question marks and rubrics in the course file (docs/obe/03-course-file.md).
// Mirrors the mark rules in auth-service/src/obe.js; the server re-validates.

export const MARK_CODES = Object.freeze({ ab: "absent", ex: "excused", wd: "withdrawn", in: "incomplete" });
const CODE_FOR_STATUS = Object.fromEntries(Object.entries(MARK_CODES).map(([code, status]) => [status, code]));

// Highest possible total of a rubric (sum of each criterion's top level).
export function rubricMaximum(rubric) {
  return (rubric?.criteria || []).reduce((sum, criterion) => sum + Math.max(0, ...(criterion.levels || []).map((level) => Number(level.score) || 0)), 0);
}

// Cell text -> mark (without studentId/question), null for blank, or an error message.
export function parseMarkInput(value, question) {
  const textValue = String(value ?? "").trim().toLowerCase();
  if (!textValue) return { mark: null };
  if (MARK_CODES[textValue]) return { mark: { status: MARK_CODES[textValue] } };
  if (question?.rubric) return { error: `${question.code} is rubric-scored: use Score, or a code (ab, ex, wd, in).` };
  const score = Number(textValue);
  if (!Number.isFinite(score) || score < 0 || score > Number(question?.maximum))
    return { error: `${question?.code}: enter 0–${question?.maximum} or ab, ex, wd, in.` };
  return { mark: { score } };
}

// Mark -> cell text.
export function markText(mark) {
  if (!mark) return "";
  if (mark.status && mark.status !== "scored") return CODE_FOR_STATUS[mark.status] || "";
  if (mark.criteria) return String(Object.values(mark.criteria).reduce((sum, score) => sum + Number(score), 0));
  return mark.score === undefined || mark.score === null ? "" : String(mark.score);
}

// Replace or remove one student's mark on one question.
export function setMark(marks, studentId, question, mark) {
  const rest = (marks || []).filter((item) => !(item.studentId === studentId && item.question === question));
  return mark ? [...rest, { studentId, question, ...mark }] : rest;
}

// CSV "registration,question,score" (header required; score may be a code).
export function parseMarksCsv(textValue, students, questions) {
  const lines = String(textValue || "").trim().split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error("The CSV needs a header and at least one row: registration,question,score");
  const byRegistration = new Map(students.map((student) => [String(student.registration_number || "").trim(), student]));
  const byCode = new Map(questions.map((question) => [question.code, question]));
  let marks = [];
  lines.slice(1).forEach((line, index) => {
    const cells = line.split(",").map((cell) => cell.trim());
    const [registration, code, value] = cells;
    const student = byRegistration.get(registration), question = byCode.get(code);
    if (cells.length !== 3 || !student || !question) throw new Error(`CSV line ${index + 2}: use registration,question,score with a roster registration and a question code (no quoted commas).`);
    const parsed = parseMarkInput(value, question);
    if (parsed.error || !parsed.mark) throw new Error(`CSV line ${index + 2}: ${parsed.error || "the score is empty."}`);
    marks = setMark(marks, student.id, question.code, parsed.mark);
  });
  return marks;
}

// Program survey form -> API body. outcomes: [{ type: "PLO"|"PEO", code }].
export function programSurveyBody(form, outcomes) {
  const toInt = (v) => (v === "" || v === undefined ? 0 : Number(v));
  const items = outcomes
    .map(({ type, code }) => ({ outcomeType: type, outcomeCode: code, counts: [0, 1, 2, 3, 4].map((i) => toInt(form.counts?.[`${type}:${code}`]?.[i])) }))
    .filter((item) => item.counts.some((n) => n > 0));
  return {
    instrument: form.instrument,
    periodLabel: String(form.periodLabel || "").trim(),
    collectedOn: form.collectedOn,
    respondents: toInt(form.respondents),
    ...(form.invited === "" || form.invited === undefined ? {} : { invited: toInt(form.invited) }),
    items,
  };
}
