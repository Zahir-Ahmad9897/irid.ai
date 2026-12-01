// Deterministic OBE calculations. Thresholds are institution choices, not PEC defaults.
import { isTaxonomyLevel, questionLevelProblem } from "./obe-taxonomy.js";
import { validateComplexProblem, validateKnowledgeProfile } from "./obe-accreditation.js";
import { scrubCourseFileText } from "./obe-privacy.js";

// v2: excused marks leave the student's maximum, withdrawn students leave the
// cohort, PLOs report student-level results and honour the mapping method.
export const OBE_CALCULATION_VERSION = "obe-attainment-v2";
const MAPPING_METHODS = ["strength_weighted", "equal"];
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
        outcomeMappings(x).some((mapping) => !plos.has(mapping.ploCode) || ![1, 2, 3].includes(mapping.strength)) ||
        new Set(outcomeMappings(x).map((mapping) => mapping.ploCode)).size !== outcomeMappings(x).length,
    )
  )
    throw new Error("CLO mapping references an unknown or duplicate PLO.");
  if (doc.indirectResults !== undefined && (!Array.isArray(doc.indirectResults) || doc.indirectResults.some((item) => !clos.has(item.clo) || !Number.isFinite(item.percentage) || item.percentage < 0 || item.percentage > 100)))
    throw new Error("Indirect assessment results need a valid CLO and percentage.");
  if (doc.calculationPolicy !== undefined) {
    const { directWeight, indirectWeight } = doc.calculationPolicy || {};
    if (!Number.isFinite(directWeight) || !Number.isFinite(indirectWeight) || directWeight < 0 || indirectWeight < 0 || Math.abs(directWeight + indirectWeight - 1) > 0.000001)
      throw new Error("Direct and indirect calculation weights must be non-negative and total 1.");
    if (doc.calculationPolicy.mappingMethod !== undefined && !MAPPING_METHODS.includes(doc.calculationPolicy.mappingMethod))
      throw new Error("Choose a supported PLO mapping method.");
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
        (x.taxonomyLevel && !isTaxonomyLevel(x.taxonomyLevel)) ||
        (x.assessmentType && !code(x.assessmentType)) ||
        (x.rubric !== undefined && !code(x.rubric)) ||
        (x.weight !== undefined && (!Number.isFinite(x.weight) || x.weight <= 0)),
    )
  )
    throw new Error(
      "Each question needs a unique code, valid CLO, positive maximum and a recognised taxonomy level.",
    );
  for (const clo of doc.clos) validateKnowledgeProfile(clo.knowledgeProfile, `CLO ${clo.code}`);
  for (const question of doc.questions) validateComplexProblem(question.complexProblem, `Question ${question.code}`);
  const cloLevels = new Map(doc.clos.map((x) => [x.code, x.taxonomyLevel]));
  for (const question of doc.questions) {
    const problem = questionLevelProblem(question.taxonomyLevel, cloLevels.get(question.clo));
    if (problem) throw new Error(`Question ${question.code} ${problem}.`);
  }
  if (
    !Number.isFinite(doc.studentTarget) ||
    doc.studentTarget < 0 ||
    doc.studentTarget > 100 ||
    !Number.isFinite(doc.cohortTarget) ||
    doc.cohortTarget < 0 ||
    doc.cohortTarget > 100
  )
    throw new Error("Attainment targets must be 0–100.");
  const rubrics = validateRubrics(doc.rubrics);
  const cloDomains = new Map(doc.clos.map((x) => [x.code, x.domain]));
  for (const question of doc.questions) {
    if (question.rubric !== undefined) {
      const rubric = rubrics.get(question.rubric);
      if (!rubric) throw new Error(`Question ${question.code} uses an unknown rubric.`);
      if (Math.abs(rubric.maximum - question.maximum) > 0.000001)
        throw new Error(`Question ${question.code} maximum must equal its rubric's highest total (${rubric.maximum}).`);
    } else if (["psychomotor", "affective"].includes(cloDomains.get(question.clo))) {
      throw new Error(`Question ${question.code} assesses a ${cloDomains.get(question.clo)} CLO and must be scored with a rubric.`);
    }
  }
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
      ((mark.status === undefined || mark.status === "scored") && (!Number.isFinite(markScore(mark, questions.get(mark.question), rubrics)) || markScore(mark, questions.get(mark.question), rubrics) < 0 || markScore(mark, questions.get(mark.question), rubrics) > questions.get(mark.question).maximum)) ||
      (mark.status && mark.status !== "scored" && ((mark.score !== undefined && mark.score !== null) || mark.criteria !== undefined))
    )
      throw new Error("Invalid, duplicate or out-of-range mark.");
    keys.add(key);
  }
  validateCourseFileArtifacts(doc);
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
// FR-OBE-RUBRIC-001: analytic rubrics. Each criterion has scored levels; a
// rubric question's maximum is the sum of the criteria's top levels, and a
// rubric-scored mark selects one level per criterion.
function validateRubrics(list) {
  const rubrics = new Map();
  if (list === undefined) return rubrics;
  if (!Array.isArray(list) || list.length > 50) throw new Error("Rubrics must be a list of at most 50.");
  for (const rubric of list) {
    if (!code(rubric?.code) || rubrics.has(rubric.code) || !text(rubric.title || "", 200) || !Array.isArray(rubric.criteria) || !rubric.criteria.length || rubric.criteria.length > 30)
      throw new Error("Each rubric needs a unique code and 1-30 criteria.");
    const criteria = new Map();
    for (const criterion of rubric.criteria) {
      if (!code(criterion?.code) || criteria.has(criterion.code) || !text(criterion.description, 2000) || !criterion.description.trim() || !Array.isArray(criterion.levels) || criterion.levels.length < 2 || criterion.levels.length > 10)
        throw new Error(`Rubric ${rubric.code} criteria need a unique code, a description and 2-10 levels.`);
      const scores = criterion.levels.map((level) => level?.score);
      if (scores.some((score) => !Number.isFinite(score) || score < 0) || new Set(scores).size !== scores.length || criterion.levels.some((level) => !text(level.descriptor, 1000) || !level.descriptor.trim()))
        throw new Error(`Rubric ${rubric.code} levels need distinct non-negative scores and descriptors.`);
      criteria.set(criterion.code, new Set(scores));
    }
    const maximum = [...criteria.values()].reduce((sum, scores) => sum + Math.max(...scores), 0);
    if (maximum <= 0) throw new Error(`Rubric ${rubric.code} must have a positive highest total.`);
    rubrics.set(rubric.code, { criteria, maximum });
  }
  return rubrics;
}
// A rubric mark's score is the sum of the selected levels; when a score is also
// given it must agree. Non-rubric marks use their score as entered.
function markScore(mark, question, rubrics) {
  if (!question?.rubric && mark.criteria !== undefined) return NaN;
  if (!question?.rubric) return mark.score;
  if (mark.criteria === undefined) return NaN; // a rubric question is scored per criterion
  const rubric = rubrics.get(question.rubric);
  if (!rubric || !mark.criteria || typeof mark.criteria !== "object" || Array.isArray(mark.criteria)) return NaN;
  const entries = Object.entries(mark.criteria);
  if (entries.length !== rubric.criteria.size || entries.some(([criterion, score]) => !rubric.criteria.get(criterion)?.has(score))) return NaN;
  const total = entries.reduce((sum, [, score]) => sum + score, 0);
  if (mark.score !== undefined && mark.score !== null && Math.abs(mark.score - total) > 0.000001) return NaN;
  return total;
}
// FR-OBE-FILE-001: course-file artifacts. An assessment is a question's
// assessmentType (quiz, mid, final...) or, without one, the question code.
export const SAMPLE_SCRIPT_BANDS = Object.freeze(["best", "average", "worst"]);
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const assessmentKeys = (doc) => [...new Set(doc.questions.map((q) => q.assessmentType || q.code))];
function validateCourseFileArtifacts(doc) {
  const assessments = new Set(assessmentKeys(doc));
  for (const [key, label, max] of [["sampleScripts", "Sample scripts", 300], ["solutions", "Solutions", 100]]) {
    if (doc[key] === undefined) continue;
    if (!Array.isArray(doc[key]) || doc[key].length > max) throw new Error(`${label} must be a list of at most ${max} items.`);
    const seen = new Set();
    for (const item of doc[key]) {
      const slot = key === "sampleScripts" ? `${item?.assessment}:${item?.band}` : String(item?.assessment);
      if (!assessments.has(item?.assessment) || !UUID_TEXT.test(String(item?.evidenceId || "")) || seen.has(slot) ||
          (key === "sampleScripts" && !SAMPLE_SCRIPT_BANDS.includes(item.band)))
        throw new Error(`${label} need an assessment of this course file, ${key === "sampleScripts" ? "a best/average/worst band, " : ""}registered evidence and no duplicates.`);
      seen.add(slot);
    }
  }
}
export const courseFileEvidenceIds = (doc) => [...(doc.sampleScripts || []), ...(doc.solutions || [])].map((item) => item.evidenceId);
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
  const rubrics = validateRubrics(doc.rubrics);
  // Withdrawal is a course-level student state: the student leaves every
  // outcome denominator instead of making the whole course file incomplete.
  const withdrawn = new Set(doc.marks.filter((x) => x.status === "withdrawn").map((x) => x.studentId));
  const weights = doc.calculationPolicy || { directWeight: 1, indirectWeight: 0 };
  const mappingMethod = doc.calculationPolicy?.mappingMethod || "strength_weighted";
  const mappingWeight = (mapping) => (mappingMethod === "equal" ? 1 : mapping.strength);
  const unassessed = (studentId, status) => ({ studentId, status, percentage: null, attained: null });
  const cohort = (students) => {
    const assessed = students.filter((student) => student.status === "assessed");
    const attained = assessed.filter((student) => student.attained).length;
    const complete = assessed.length > 0 && students.every((student) => student.status !== "incomplete");
    return { assessed: assessed.length, attained, excluded: students.length - assessed.length, complete, percentage: complete ? (attained / assessed.length) * 100 : null };
  };
  const cloResults = doc.clos.map((clo) => {
    const questions = doc.questions.filter((q) => q.clo === clo.code);
    const maximum = questions.reduce((s, q) => s + q.maximum, 0);
    const students = studentIds.map((studentId) => {
      if (withdrawn.has(studentId)) return unassessed(studentId, "withdrawn");
      let earned = 0, possible = 0, missing = questions.length === 0;
      for (const question of questions) {
        const mark = marks.get(`${studentId}:${question.code}`);
        if (!mark || mark.status === "incomplete") { missing = true; continue; }
        if (mark.status === "excused") continue; // excluded from numerator and denominator
        possible += question.maximum;
        earned += mark.status === undefined || mark.status === "scored" ? markScore(mark, question, rubrics) : 0; // absent scores zero
      }
      if (missing) return unassessed(studentId, "incomplete");
      if (!possible) return unassessed(studentId, "excused");
      const percentage = (earned / possible) * 100;
      return { studentId, status: "assessed", percentage, attained: percentage >= doc.studentTarget };
    });
    const summary = cohort(students);
    const directPercentage = summary.percentage;
    const indirect = (doc.indirectResults || []).find((item) => item.clo === clo.code)?.percentage ?? null;
    const percentage = directPercentage === null || (weights.indirectWeight > 0 && indirect === null) ? null : directPercentage * weights.directWeight + (indirect || 0) * weights.indirectWeight;
    const exclusionNote = summary.excluded ? ` ${summary.excluded} excused or withdrawn student(s) were excluded.` : "";
    return {
      code: clo.code,
      maximum,
      assessedQuestions: questions.map((question) => question.code),
      attainedStudents: summary.attained,
      assessedStudents: summary.assessed,
      excludedStudents: summary.excluded,
      rosterSize: studentIds.length,
      students,
      directPercentage,
      indirectPercentage: indirect,
      percentage,
      attained: percentage === null ? null : percentage >= doc.cohortTarget,
      explanation: summary.complete
        ? `${summary.attained} of ${summary.assessed} students met the ${doc.studentTarget}% individual target across ${questions.length} mapped question(s).${exclusionNote}`
        : summary.assessed === 0 && students.every((student) => student.status !== "incomplete") && studentIds.length
          ? "No student was assessed on this CLO; every student was excused or withdrawn."
          : "Attainment is incomplete because one or more mapped marks are missing or marked incomplete.",
    };
  });
  const ploResults = doc.plos.map((plo) => {
    const linked = cloResults.map((clo) => ({ result: clo, mapping: outcomeMappings(doc.clos.find((x) => x.code === clo.code)).find((mapping) => mapping.ploCode === plo.code) })).filter((item) => item.mapping);
    const weightTotal = linked.reduce((s, x) => s + mappingWeight(x.mapping), 0);
    const percentage =
      linked.length && linked.every((x) => x.result.percentage !== null)
        ? linked.reduce((s, x) => s + x.result.percentage * mappingWeight(x.mapping), 0) / weightTotal
        : null;
    // Student-level PLO attainment: mapping-weighted mean of the student's own
    // CLO percentages, judged against the individual (student) target.
    const students = studentIds.map((studentId, index) => {
      if (withdrawn.has(studentId)) return unassessed(studentId, "withdrawn");
      const rows = linked.map(({ result, mapping }) => ({ student: result.students[index], weight: mappingWeight(mapping) }));
      if (!rows.length || rows.some((row) => row.student.status === "incomplete")) return unassessed(studentId, "incomplete");
      const assessedRows = rows.filter((row) => row.student.status === "assessed");
      if (!assessedRows.length) return unassessed(studentId, "excused");
      const studentPercentage = assessedRows.reduce((s, row) => s + row.student.percentage * row.weight, 0) / assessedRows.reduce((s, row) => s + row.weight, 0);
      return { studentId, status: "assessed", percentage: studentPercentage, attained: studentPercentage >= doc.studentTarget };
    });
    const summary = cohort(students);
    const methodLabel = mappingMethod === "equal" ? "Equally weighted" : "Mapping-strength weighted";
    return {
      code: plo.code,
      percentage,
      attained: percentage === null ? null : percentage >= doc.cohortTarget,
      students,
      attainedStudents: summary.attained,
      assessedStudents: summary.assessed,
      studentAttainmentPercentage: summary.percentage,
      contributions: linked.map(({ result, mapping }) => ({ cloCode: result.code, percentage: result.percentage, strength: mapping.strength })),
      explanation: linked.length
        ? `${methodLabel} result from ${linked.map(({ result, mapping }) => `${result.code} (strength ${mapping.strength})`).join(", ")}.`
        : "No CLO is mapped to this PLO.",
    };
  });
  return {
    method:
      `question-weighted direct CLO score excluding excused questions and withdrawn students; policy-weighted direct/indirect attainment; ${mappingMethod === "equal" ? "equally" : "mapping-strength"}-weighted course PLO contribution; student-level PLO results`,
    calculationVersion: OBE_CALCULATION_VERSION,
    mappingMethod,
    studentTarget: doc.studentTarget,
    cohortTarget: doc.cohortTarget,
    clos: cloResults,
    plos: ploResults,
    complete:
      cloResults.length > 0 && cloResults.every((x) => x.percentage !== null),
  };
}
// `roster` (name, registration_number) lets free text be scrubbed of the
// students actually enrolled (FR-OBE-AGENT-PRIV-002).
export function minimizeObeEvidenceForAgents(doc, studentIds, roster = []) {
  const attainment = calculateAttainment(doc, studentIds);
  const { document: scrubbed, redactions } = scrubCourseFileText(doc, roster);
  return {
    ...scrubbed,
    marks: [],
    attainment: {
      ...attainment,
      clos: attainment.clos.map(({ students: _students, ...clo }) => clo),
      plos: attainment.plos.map(({ students: _students, ...plo }) => plo),
    },
    marksSummary: {
      rosterSize: studentIds.length,
      recordCount: doc.marks.length,
      individualRecordsWithheld: true,
      freeTextRedactions: redactions,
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
    missingSampleScripts: assessmentKeys(doc)
      .map((assessment) => ({ assessment, bands: SAMPLE_SCRIPT_BANDS.filter((band) => !(doc.sampleScripts || []).some((item) => item.assessment === assessment && item.band === band)) }))
      .filter((item) => item.bands.length),
    missingSolutions: assessmentKeys(doc).filter((assessment) => !(doc.solutions || []).some((item) => item.assessment === assessment)),
    mode: "deterministic structural checks; academic review required",
  };
}
