// Deterministic OBE calculations. Thresholds are institution choices, not PEC defaults.
const code = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
const text = (value, max) => typeof value === "string" && value.length <= max;
export function validateObe(doc) {
  if (!doc || !text(doc.outline, 40000) || !text(doc.feedback, 20000))
    throw new Error("Outline and feedback must be bounded text.");
  for (const key of ["clos", "plos", "questions", "marks", "weeklyPlan", "cqi"])
    if (!Array.isArray(doc[key])) throw new Error(`Missing ${key} list.`);
  if (
    doc.clos.length > 100 ||
    doc.plos.length > 100 ||
    doc.questions.length > 500 ||
    doc.marks.length > 10000 ||
    doc.weeklyPlan.length > 100 ||
    doc.cqi.length > 100
  )
    throw new Error("Course file exceeds supported limits.");
  for (const key of ["clos", "plos"]) {
    const items = doc[key];
    if (
      new Set(items.map((x) => x.code)).size !== items.length ||
      items.some((x) => !code(x.code) || !text(x.description, 2000))
    )
      throw new Error("Outcome codes must be unique with descriptions.");
  }
  const clos = new Set(doc.clos.map((x) => x.code)),
    plos = new Set(doc.plos.map((x) => x.code));
  if (
    doc.clos.some(
      (x) =>
        (!Array.isArray(x.plos) && !Array.isArray(x.mappings)) ||
        outcomeMappings(x).some((mapping) => !plos.has(mapping.ploCode) || ![1, 2, 3].includes(mapping.strength)),
    )
  )
    throw new Error("CLO mapping references an unknown or duplicate PLO.");
  if (doc.indirectResults !== undefined && (!Array.isArray(doc.indirectResults) || doc.indirectResults.some((item) => !clos.has(item.clo) || !Number.isFinite(item.percentage) || item.percentage < 0 || item.percentage > 100)))
    throw new Error("Indirect assessment results need a valid CLO and percentage.");
  if (doc.calculationPolicy !== undefined) {
    const { directWeight, indirectWeight } = doc.calculationPolicy || {};
    if (!Number.isFinite(directWeight) || !Number.isFinite(indirectWeight) || directWeight < 0 || indirectWeight < 0 || Math.abs(directWeight + indirectWeight - 1) > 0.000001)
      throw new Error("Direct and indirect calculation weights must be non-negative and total 1.");
  }
  if (
    new Set(doc.questions.map((x) => x.code)).size !== doc.questions.length ||
    doc.questions.some(
      (x) =>
        !code(x.code) ||
        !clos.has(x.clo) ||
        !Number.isFinite(x.maximum) ||
        x.maximum <= 0 ||
        x.maximum > 10000 ||
        !text(x.text || "", 5000) ||
        (x.taxonomyLevel && !/^[CAP][1-6]$/.test(x.taxonomyLevel)) ||
        (x.assessmentType && !code(x.assessmentType)) ||
        (x.weight !== undefined && (!Number.isFinite(x.weight) || x.weight <= 0)),
    )
  )
    throw new Error(
      "Each question needs a unique code, valid CLO and positive maximum.",
    );
  if (
    !Number.isFinite(doc.studentTarget) ||
    doc.studentTarget < 0 ||
    doc.studentTarget > 100 ||
    !Number.isFinite(doc.cohortTarget) ||
    doc.cohortTarget < 0 ||
    doc.cohortTarget > 100
  )
    throw new Error("Attainment targets must be 0–100.");
  const questions = new Map(doc.questions.map((x) => [x.code, x]));
  const keys = new Set();
  for (const mark of doc.marks) {
    const key = `${mark.studentId}:${mark.question}`;
    if (
      !text(mark.studentId, 100) ||
      !mark.studentId ||
      !questions.has(mark.question) ||
      keys.has(key) ||
      ![undefined, "scored", "absent", "excused", "withdrawn", "incomplete"].includes(mark.status) ||
      ((mark.status === undefined || mark.status === "scored") && (!Number.isFinite(mark.score) || mark.score < 0 || mark.score > questions.get(mark.question).maximum)) ||
      (mark.status && mark.status !== "scored" && mark.score !== undefined && mark.score !== null)
    )
      throw new Error("Invalid, duplicate or out-of-range mark.");
    keys.add(key);
  }
  if (
    new Set(doc.weeklyPlan.map((x) => x.week)).size !== doc.weeklyPlan.length ||
    doc.weeklyPlan.some(
      (x) =>
        !Number.isInteger(x.week) ||
        x.week < 1 ||
        x.week > 100 ||
        !text(x.topic, 2000) ||
        !x.topic.trim(),
    )
  )
    throw new Error("Weekly plans need unique week numbers and non-empty topics.");
  if (
    doc.cqi.some(
      (x) =>
        !text(x.action, 4000) ||
        !x.action.trim() ||
        !text(x.owner, 200) ||
        !x.owner.trim() ||
        !["open", "in_progress", "closed"].includes(x.status),
    )
  )
    throw new Error("CQI actions need an owner and valid status.");
  return doc;
}
function outcomeMappings(clo) {
  return Array.isArray(clo.mappings)
    ? clo.mappings
    : (clo.plos || []).map((ploCode) => ({ ploCode, strength: 1 }));
}
export function calculateAttainment(doc, studentIds) {
  validateObe(doc);
  const roster = new Set(studentIds);
  if (doc.marks.some((x) => !roster.has(x.studentId)))
    throw new Error("Marks include a student outside this offering.");
  const marks = new Map(doc.marks.map((x) => [`${x.studentId}:${x.question}`, x]));
  const cloResults = doc.clos.map((clo) => {
    const questions = doc.questions.filter((q) => q.clo === clo.code);
    const maximum = questions.reduce((s, q) => s + q.maximum, 0);
    const students = studentIds.map((studentId) => {
      const complete =
        questions.length > 0 &&
        questions.every((q) => {
          const mark = marks.get(`${studentId}:${q.code}`);
          return mark && !["incomplete", "withdrawn"].includes(mark.status);
        });
      const score = questions.reduce(
        (s, q) => s + (marks.get(`${studentId}:${q.code}`)?.score || 0),
        0,
      );
      const percentage = complete ? (score / maximum) * 100 : null;
      return {
        studentId,
        percentage,
        attained: percentage === null ? null : percentage >= doc.studentTarget,
      };
    });
    const complete =
      studentIds.length > 0 && students.every((x) => x.attained !== null);
    const directPercentage = complete
      ? (students.filter((x) => x.attained).length / studentIds.length) * 100
      : null;
    const indirect = (doc.indirectResults || []).find((item) => item.clo === clo.code)?.percentage ?? null;
    const weights = doc.calculationPolicy || { directWeight: 1, indirectWeight: 0 };
    const percentage = directPercentage === null || (weights.indirectWeight > 0 && indirect === null) ? null : directPercentage * weights.directWeight + (indirect || 0) * weights.indirectWeight;
    return {
      code: clo.code,
      maximum,
      assessedQuestions: questions.map((question) => question.code),
      attainedStudents: students.filter((student) => student.attained === true).length,
      rosterSize: studentIds.length,
      students,
      directPercentage,
      indirectPercentage: indirect,
      percentage,
      attained: percentage === null ? null : percentage >= doc.cohortTarget,
      explanation: complete
        ? `${students.filter((student) => student.attained).length} of ${studentIds.length} students met the ${doc.studentTarget}% individual target across ${questions.length} mapped question(s).`
        : "Attainment is incomplete because one or more mapped marks are missing or excluded.",
    };
  });
  const ploResults = doc.plos.map((plo) => {
    const linked = cloResults.map((clo) => ({ result: clo, mapping: outcomeMappings(doc.clos.find((x) => x.code === clo.code)).find((mapping) => mapping.ploCode === plo.code) })).filter((item) => item.mapping);
    const percentage =
      linked.length && linked.every((x) => x.result.percentage !== null)
        ? linked.reduce((s, x) => s + x.result.percentage * x.mapping.strength, 0) / linked.reduce((s, x) => s + x.mapping.strength, 0)
        : null;
    return {
      code: plo.code,
      percentage,
      attained: percentage === null ? null : percentage >= doc.cohortTarget,
      contributions: linked.map(({ result, mapping }) => ({ cloCode: result.code, percentage: result.percentage, strength: mapping.strength })),
      explanation: linked.length
        ? `Mapping-strength weighted result from ${linked.map(({ result, mapping }) => `${result.code} (strength ${mapping.strength})`).join(", ")}.`
        : "No CLO is mapped to this PLO.",
    };
  });
  return {
    method:
      "question-weighted direct CLO score; policy-weighted direct/indirect attainment; mapping-strength-weighted course PLO contribution",
    studentTarget: doc.studentTarget,
    cohortTarget: doc.cohortTarget,
    clos: cloResults,
    plos: ploResults,
    complete:
      cloResults.length > 0 && cloResults.every((x) => x.percentage !== null),
  };
}
export function minimizeObeEvidenceForAgents(doc, studentIds) {
  const attainment = calculateAttainment(doc, studentIds);
  return {
    ...doc,
    marks: [],
    attainment: {
      ...attainment,
      clos: attainment.clos.map(({ students: _students, ...clo }) => clo),
    },
    marksSummary: {
      rosterSize: studentIds.length,
      recordCount: doc.marks.length,
      individualRecordsWithheld: true,
    },
  };
}
export function scrutinize(doc) {
  validateObe(doc);
  return {
    totalMarks: doc.questions.reduce((s, q) => s + q.maximum, 0),
    unassessedClos: doc.clos
      .filter((c) => !doc.questions.some((q) => q.clo === c.code))
      .map((c) => c.code),
    unmappedClos: doc.clos.filter((c) => !outcomeMappings(c).length).map((c) => c.code),
    mode: "deterministic structural checks; academic review required",
  };
}
