import { isObeDomain, isTaxonomyLevel, levelMatchesDomain, questionLevelProblem } from "./obe-taxonomy.js";
import { ACTIVITY_ATTRIBUTES, GRADUATE_ATTRIBUTES, KNOWLEDGE_PROFILE, PROBLEM_ATTRIBUTES, validateComplexProblem, validateGraduateAttribute, validateKnowledgeProfile } from "./obe-accreditation.js";

const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAPPING_STRENGTHS = new Set([1, 2, 3]);

export function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function bounded(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`${label} is required and must be at most ${max} characters.`);
  return value.trim();
}

function uniqueCodes(items, label) {
  if (!Array.isArray(items) || items.length > 100) throw new Error(`${label} must be a bounded list.`);
  const seen = new Set();
  return items.map((item) => {
    if (!CODE.test(item?.code || "") || seen.has(item.code)) throw new Error(`${label} codes must be unique.`);
    seen.add(item.code);
    return { code: item.code, description: bounded(item.description, 2000, `${label} description`) };
  });
}

export const ACCREDITATION_BODIES = Object.freeze(["PEC", "HEC", "other"]);
export function validateProgramVersion(input) {
  const plos = uniqueCodes(input?.plos, "PLO").map((plo, index) => {
    const domain = input.plos[index].domain;
    // An omitted domain defaults to cognitive; a misspelt one is an error, not a silent rewrite.
    if (domain !== undefined && domain !== null && domain !== "" && !isObeDomain(domain))
      throw new Error(`PLO ${plo.code} has an unknown learning domain; use cognitive, psychomotor or affective.`);
    const graduateAttribute = validateGraduateAttribute(input.plos[index].graduateAttribute, `PLO ${plo.code}`);
    return { ...plo, domain: domain || "cognitive", ...(graduateAttribute ? { graduateAttribute } : {}) };
  });
  const ploCodes = new Set(plos.map((plo) => plo.code));
  // FR-OBE-PEO-001: a PEO names the PLOs that prepare graduates for it.
  const peos = uniqueCodes(input?.peos, "PEO").map((peo, index) => {
    const mapped = input.peos[index].ploCodes;
    if (mapped === undefined) return peo;
    if (!Array.isArray(mapped) || new Set(mapped).size !== mapped.length || mapped.some((code) => !ploCodes.has(code)))
      throw new Error(`PEO ${peo.code} must map to distinct PLOs of this program version.`);
    return { ...peo, ploCodes: mapped };
  });
  if (!isCalendarDate(input?.effectiveFrom)) throw new Error("A valid effective date is required.");
  const curriculum = Array.isArray(input?.curriculum) ? input.curriculum : [];
  if (curriculum.length > 500 || curriculum.some((row) => !CODE.test(row?.courseCode || "") || !Number.isFinite(row?.creditHours) || row.creditHours <= 0 || row.creditHours > 12))
    throw new Error("Curriculum rows require a course code and valid credit hours.");
  if (new Set(curriculum.map((row) => row.courseCode)).size !== curriculum.length) throw new Error("Each curriculum course code appears once.");
  const accreditationBody = input?.accreditationBody ?? "other";
  if (!ACCREDITATION_BODIES.includes(accreditationBody)) throw new Error("Accreditation body must be PEC, HEC or other.");
  const mission = input?.mission === undefined || input.mission === null || input.mission === "" ? null : bounded(input.mission, 4000, "Program mission");
  // FR-OBE-PLO-001 (PEC): PLOs cover the 12 graduate attributes; PEOs derive
  // from the mission and each is served by at least one PLO.
  if (accreditationBody === "PEC") {
    const unmapped = plos.filter((plo) => !plo.graduateAttribute).map((plo) => plo.code);
    if (unmapped.length) throw new Error(`PEC programs map every PLO to a graduate attribute; missing for ${unmapped.join(", ")}.`);
    const covered = new Set(plos.map((plo) => plo.graduateAttribute));
    const missing = GRADUATE_ATTRIBUTES.filter((ga) => !covered.has(ga));
    if (missing.length) throw new Error(`PEC programs cover all 12 graduate attributes; missing ${missing.join(", ")}.`);
    if (!mission) throw new Error("PEC programs state the mission their PEOs derive from.");
    const loose = peos.filter((peo) => !peo.ploCodes?.length).map((peo) => peo.code);
    if (!peos.length || loose.length) throw new Error(`PEC programs map every PEO to at least one PLO${loose.length ? `; missing for ${loose.join(", ")}` : ""}.`);
  }
  return { effectiveFrom: input.effectiveFrom, source: bounded(input.source, 2000, "Approved source"), accreditationBody, mission, peos, plos, curriculum };
}

// FR-OBE-PLO-002: curriculum coverage of a program version from its approved
// course specifications: courses mapping and assessing each PLO, graduate
// attributes, PEO links, knowledge profile and complex engineering problems.
export function analyzeProgramCoverage(version, specifications, { minCourses = 1 } = {}) {
  if (!Number.isInteger(minCourses) || minCourses < 1 || minCourses > 50) throw new Error("Minimum courses per PLO must be an integer from 1 to 50.");
  const plos = (version.plos || []).map((plo) => {
    const mappedBy = new Set(), assessedBy = new Set();
    for (const spec of specifications) {
      const clos = (spec.specification?.clos || []).filter((clo) => (clo.mappings || []).some((m) => m.ploCode === plo.code));
      if (!clos.length) continue;
      mappedBy.add(spec.courseCode);
      const cloCodes = new Set(clos.map((clo) => clo.code));
      if ((spec.specification?.assessmentBlueprint || []).some((item) => cloCodes.has(item.clo))) assessedBy.add(spec.courseCode);
    }
    return { code: plo.code, graduateAttribute: plo.graduateAttribute || null, mappedBy: [...mappedBy].sort(), assessedBy: [...assessedBy].sort(),
      belowMinimum: assessedBy.size < minCourses };
  });
  const coveredGa = new Set(plos.map((plo) => plo.graduateAttribute).filter(Boolean));
  const linkedPlos = new Set((version.peos || []).flatMap((peo) => peo.ploCodes || []));
  const wk = new Map(KNOWLEDGE_PROFILE.map((code) => [code, new Set()]));
  const cep = [];
  for (const spec of specifications) {
    for (const clo of spec.specification?.clos || []) for (const code of clo.knowledgeProfile || []) wk.get(code)?.add(spec.courseCode);
    for (const item of spec.specification?.assessmentBlueprint || [])
      if (item.complexProblem) cep.push({ courseCode: spec.courseCode, item: item.code, wp: item.complexProblem.wp, ea: item.complexProblem.ea || [] });
  }
  return {
    minCourses,
    plos,
    plosBelowMinimum: plos.filter((plo) => plo.belowMinimum).map((plo) => plo.code),
    graduateAttributesMissing: GRADUATE_ATTRIBUTES.filter((ga) => !coveredGa.has(ga)),
    plosWithoutPeo: plos.filter((plo) => !linkedPlos.has(plo.code)).map((plo) => plo.code),
    knowledgeProfile: KNOWLEDGE_PROFILE.map((code) => ({ code, courses: [...wk.get(code)].sort() })),
    knowledgeProfileMissing: KNOWLEDGE_PROFILE.filter((code) => !wk.get(code).size),
    complexProblems: cep,
    problemAttributesMissing: PROBLEM_ATTRIBUTES.filter((code) => !cep.some((item) => item.wp.includes(code))),
    activityAttributesMissing: ACTIVITY_ATTRIBUTES.filter((code) => !cep.some((item) => item.ea.includes(code))),
  };
}

export function validateCourseSpecification(input, allowedPlos = []) {
  const plos = new Set(allowedPlos);
  const clos = uniqueCodes(input?.clos, "CLO").map((clo, index) => {
    const source = input.clos[index];
    if (!isObeDomain(source.domain) || !isTaxonomyLevel(source.taxonomyLevel)) throw new Error("Every CLO needs a valid domain and taxonomy level.");
    if (!levelMatchesDomain(source.taxonomyLevel, source.domain))
      throw new Error(`${clo.code} taxonomy level ${source.taxonomyLevel} does not belong to the ${source.domain} domain.`);
    if (!Array.isArray(source.mappings) || !source.mappings.length || source.mappings.some((m) => !plos.has(m.ploCode) || !MAPPING_STRENGTHS.has(m.strength)))
      throw new Error("Every CLO must map to an approved PLO with strength 1, 2, or 3.");
    if (new Set(source.mappings.map((m) => m.ploCode)).size !== source.mappings.length)
      throw new Error(`${clo.code} maps to the same PLO more than once.`);
    const mappings = source.mappings.map((m) => ({ ploCode: m.ploCode, strength: m.strength }));
    const knowledgeProfile = validateKnowledgeProfile(source.knowledgeProfile, clo.code);
    return { ...clo, domain: source.domain, taxonomyLevel: source.taxonomyLevel, mappings, teachingMethods: (source.teachingMethods || []).slice(0, 20).map(String), ...(knowledgeProfile ? { knowledgeProfile } : {}) };
  });
  if (!clos.length) throw new Error("At least one CLO is required.");
  const outline = bounded(input?.outline, 40000, "Course outline");
  const assessmentBlueprint = validateBlueprint(input.assessmentBlueprint, new Set(clos.map((clo) => clo.code)));
  const cloLevels = new Map(clos.map((clo) => [clo.code, clo.taxonomyLevel]));
  for (const item of assessmentBlueprint) {
    const problem = questionLevelProblem(item.taxonomyLevel, cloLevels.get(item.clo));
    if (problem) throw new Error(`Blueprint item ${item.code} ${problem}.`);
  }
  return { outline, clos, weeklyPlan: validateWeeklyPlan(input.weeklyPlan), assessmentBlueprint };
}

// An approved specification seeds every course file of the course, so its plan
// and blueprint must already satisfy the course-file rules in obe.js.
function validateWeeklyPlan(rows = []) {
  if (!Array.isArray(rows) || rows.length > 100) throw new Error("Weekly plan must be a list of at most 100 weeks.");
  const weeks = new Set();
  return rows.map((row) => {
    if (!Number.isInteger(row?.week) || row.week < 1 || row.week > 100 || weeks.has(row.week) || typeof row.topic !== "string" || !row.topic.trim() || row.topic.length > 2000)
      throw new Error("Weekly plans need unique week numbers and non-empty topics.");
    weeks.add(row.week);
    return { week: row.week, topic: row.topic.trim() };
  });
}

function validateBlueprint(rows = [], cloCodes) {
  if (!Array.isArray(rows) || rows.length > 500) throw new Error("Assessment blueprint must be a list of at most 500 items.");
  const codes = new Set();
  return rows.map((row) => {
    if (
      !CODE.test(row?.code || "") || codes.has(row.code) || !cloCodes.has(row.clo) ||
      !Number.isFinite(row.maximum) || row.maximum <= 0 || row.maximum > 10000 ||
      (row.taxonomyLevel && !isTaxonomyLevel(row.taxonomyLevel)) ||
      (row.assessmentType && !CODE.test(row.assessmentType)) ||
      (row.rubric !== undefined && !CODE.test(row.rubric)) ||
      (row.weight !== undefined && (!Number.isFinite(row.weight) || row.weight <= 0)) ||
      (row.text !== undefined && (typeof row.text !== "string" || row.text.length > 5000))
    )
      throw new Error("Each assessment blueprint item needs a unique code, a CLO from this specification, a positive maximum and a recognised taxonomy level.");
    codes.add(row.code);
    const item = { code: row.code, clo: row.clo, maximum: row.maximum };
    for (const key of ["taxonomyLevel", "assessmentType", "weight", "text", "rubric"]) if (row[key] !== undefined && row[key] !== "") item[key] = row[key];
    const complexProblem = validateComplexProblem(row.complexProblem, `Blueprint item ${row.code}`);
    if (complexProblem) item.complexProblem = complexProblem;
    return item;
  });
}

function boundedObject(value, label, maxLength = 10000) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value) || JSON.stringify(value).length > maxLength)
    throw new Error(`${label} must be an object of at most ${maxLength} characters.`);
  return value;
}

// Must match the CHECK constraint (migration 143).
export const EVIDENCE_TYPES = Object.freeze(["course_outline", "assessment", "rubric", "moderation", "result", "minutes", "cqi", "sample_script", "solution", "survey", "other"]);
export function validateEvidence(input) {
  const types = new Set(EVIDENCE_TYPES);
  if (!types.has(input?.evidenceType)) throw new Error("Choose a valid evidence type.");
  if (input.contentHash && !/^[a-fA-F0-9]{64}$/.test(input.contentHash)) throw new Error("Evidence hash must be SHA-256 hexadecimal.");
  return { evidenceType: input.evidenceType, title: bounded(input.title, 200, "Evidence title"), reference: bounded(input.reference, 2000, "Evidence reference"), contentHash: input.contentHash || null, metadata: boundedObject(input.metadata, "Evidence metadata") };
}

export function validateAccreditationReference(input) {
  const authorities = new Set(["HEC", "PEC", "institution", "other"]);
  if (!authorities.has(input?.authority)) throw new Error("Choose a valid reference authority.");
  if (input?.contentHash && !/^[a-fA-F0-9]{64}$/.test(input.contentHash))
    throw new Error("Reference hash must be SHA-256 hexadecimal.");
  if (input?.effectiveFrom && !/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom))
    throw new Error("Reference effective date must use YYYY-MM-DD.");
  return {
    authority: input.authority,
    documentCode: bounded(input.documentCode, 100, "Document code"),
    title: bounded(input.title, 300, "Reference title"),
    versionLabel: bounded(input.versionLabel, 100, "Version label"),
    sourceReference: bounded(input.sourceReference, 2000, "Controlled source reference"),
    approvedExcerpt: bounded(input.approvedExcerpt, 12000, "Approved excerpt"),
    effectiveFrom: input.effectiveFrom || null,
    contentHash: input.contentHash || null,
  };
}

export function validateCqi(input) {
  if (input?.dueOn && !isCalendarDate(input.dueOn)) throw new Error("CQI due date must be a real date in YYYY-MM-DD format.");
  if (input?.evidenceIds !== undefined && (!Array.isArray(input.evidenceIds) || input.evidenceIds.length > 100 || input.evidenceIds.some((id) => !UUID.test(String(id)))))
    throw new Error("CQI evidence links must be a list of at most 100 evidence identifiers.");
  return {
    outcomeCode: bounded(input?.outcomeCode, 40, "Outcome code"),
    rootCause: bounded(input?.rootCause, 4000, "Root cause"),
    action: bounded(input?.action, 4000, "Improvement action"),
    successMeasure: bounded(input?.successMeasure, 2000, "Success measure"),
    dueOn: input?.dueOn || null,
    baseline: input?.baseline && typeof input.baseline === "object" && !Array.isArray(input.baseline) ? input.baseline : {},
    evidenceIds: [...new Set(input?.evidenceIds || [])],
  };
}

export function validateModeration(input) {
  if (!["pre_assessment", "post_assessment"].includes(input?.stage)) throw new Error("Choose a valid moderation stage.");
  if (!["approved", "changes_requested"].includes(input?.decision)) throw new Error("Choose a valid moderation decision.");
  if (!["subject_expert", "qec_reviewer", "department_approver"].includes(input?.reviewerRole)) throw new Error("Choose a valid moderation reviewer role.");
  return { stage: input.stage, decision: input.decision, reviewerRole: input.reviewerRole, reason: bounded(input.reason, 4000, "Moderation reason"), checklist: boundedObject(input.checklist, "Moderation checklist") };
}

export function aggregateProgramAttainment(rows, cohortTarget) {
  if (!Number.isFinite(cohortTarget) || cohortTarget < 0 || cohortTarget > 100) throw new Error("Cohort target must be 0–100.");
  const grouped = new Map();
  for (const row of rows) {
    if (!Number.isFinite(row.percentage) || !Number.isFinite(row.weight) || row.weight <= 0) continue;
    const current = grouped.get(row.ploCode) || { weighted: 0, weight: 0, contributions: 0 };
    current.weighted += row.percentage * row.weight;
    current.weight += row.weight;
    current.contributions++;
    grouped.set(row.ploCode, current);
  }
  return [...grouped.entries()].map(([code, value]) => ({ code, percentage: value.weighted / value.weight, contributions: value.contributions, attained: value.weighted / value.weight >= cohortTarget }));
}

// FR-OBE-PROG-002: per-student program PLO attainment. Each approved course
// file contributes the student's own course-level PLO percentage, weighted by
// the course's credit hours (curriculum) times its total mapping weight to the
// PLO. A student attains a PLO when the weighted mean reaches the student
// target; the cohort attains it when the share of attaining students reaches
// the cohort target.
export function aggregateStudentProgramAttainment(courses, { studentTarget, cohortTarget, creditHours = new Map(), students = null }) {
  for (const [label, value] of [["Student target", studentTarget], ["Cohort target", cohortTarget]])
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`${label} must be 0–100.`);
  const perStudent = new Map(); // studentId -> ploCode -> rows
  const unweightedCourses = new Set();
  for (const course of courses) {
    const credits = creditHours.get(course.courseCode);
    if (!credits) unweightedCourses.add(course.courseCode);
    for (const plo of course.plos || []) {
      const mappingWeight = (plo.contributions || []).reduce((sum, item) => sum + (course.mappingMethod === "equal" ? 1 : Number(item.strength) || 1), 0) || 1;
      const weight = (credits || 1) * mappingWeight;
      for (const row of plo.students || []) {
        if (row.status !== "assessed" || !Number.isFinite(row.percentage)) continue;
        if (students && !students.has(row.studentId)) continue;
        const byPlo = perStudent.get(row.studentId) || new Map();
        const list = byPlo.get(plo.code) || [];
        list.push({ courseCode: course.courseCode, percentage: row.percentage, weight });
        byPlo.set(plo.code, list);
        perStudent.set(row.studentId, byPlo);
      }
    }
  }
  const studentResults = [...perStudent.entries()].map(([studentId, byPlo]) => ({
    studentId,
    plos: [...byPlo.entries()].map(([code, rows]) => {
      const percentage = rows.reduce((sum, row) => sum + row.percentage * row.weight, 0) / rows.reduce((sum, row) => sum + row.weight, 0);
      return { code, percentage, attained: percentage >= studentTarget, courses: rows };
    }).sort((a, b) => a.code.localeCompare(b.code)),
  })).sort((a, b) => a.studentId.localeCompare(b.studentId));
  const codes = [...new Set(studentResults.flatMap((student) => student.plos.map((plo) => plo.code)))].sort();
  const plos = codes.map((code) => {
    const rows = studentResults.map((student) => student.plos.find((plo) => plo.code === code)).filter(Boolean);
    const attainedStudents = rows.filter((row) => row.attained).length;
    const studentAttainmentPercentage = (attainedStudents / rows.length) * 100;
    return { code, assessedStudents: rows.length, attainedStudents, studentAttainmentPercentage,
      meanPercentage: rows.reduce((sum, row) => sum + row.percentage, 0) / rows.length, attained: studentAttainmentPercentage >= cohortTarget };
  });
  return { studentTarget, cohortTarget, plos, students: studentResults, unweightedCourses: [...unweightedCourses].sort() };
}

export function analyzeLongitudinalAttainment(observations, cohortTarget) {
  if (!Array.isArray(observations) || observations.length > 10000) throw new Error("Longitudinal observations must be a bounded list.");
  if (!Number.isFinite(cohortTarget) || cohortTarget < 0 || cohortTarget > 100) throw new Error("Cohort target must be 0–100.");
  const grouped = new Map();
  for (const item of observations) {
    if (!CODE.test(item?.outcomeCode || "") || !Number.isFinite(item?.percentage) || item.percentage < 0 || item.percentage > 100 || !/^\d{4}-\d{2}-\d{2}$/.test(item?.periodStart || "")) continue;
    const rows = grouped.get(item.outcomeCode) || [];
    rows.push({ period: String(item.period || item.periodStart), periodStart: item.periodStart, courseCode: String(item.courseCode || ""), percentage: item.percentage, belowTarget: item.percentage < cohortTarget });
    grouped.set(item.outcomeCode, rows);
  }
  return [...grouped.entries()].map(([outcomeCode, history]) => {
    history.sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.courseCode.localeCompare(b.courseCode));
    let run = 0, longestGapRun = 0;
    for (const point of history) { run = point.belowTarget ? run + 1 : 0; longestGapRun = Math.max(longestGapRun, run); }
    const first = history[0]?.percentage ?? null, latest = history.at(-1)?.percentage ?? null;
    return { outcomeCode, history, observations: history.length, latestPercentage: latest, changePercentagePoints: first === null ? null : Number((latest - first).toFixed(2)), longestGapRun, recurringGap: longestGapRun >= 2 };
  }).sort((a, b) => Number(b.recurringGap) - Number(a.recurringGap) || a.outcomeCode.localeCompare(b.outcomeCode));
}

// ---------------------------------------------------------------------------
// FR-OBE-SURVEY-001: indirect assessment instruments. Items hold aggregated
// counts per Likert level 1..5 (index 0 = level 1); no respondent identities.
export const SURVEY_INSTRUMENTS = Object.freeze(["course_exit", "graduating_exit", "alumni", "employer"]);
export const SURVEY_OUTCOME_TYPES = Object.freeze({ course_exit: ["CLO"], graduating_exit: ["PLO"], alumni: ["PLO", "PEO"], employer: ["PLO", "PEO"] });
export function validateSurvey(input, allowedOutcomes) {
  if (!SURVEY_INSTRUMENTS.includes(input?.instrument)) throw new Error("Choose a course exit, graduating exit, alumni or employer survey.");
  if (!isCalendarDate(input.collectedOn)) throw new Error("Survey collection date must be a real date in YYYY-MM-DD format.");
  const respondents = input.respondents;
  if (!Number.isInteger(respondents) || respondents < 1 || respondents > 100000) throw new Error("Respondents must be a whole number from 1 to 100000.");
  if (input.invited !== undefined && input.invited !== null && (!Number.isInteger(input.invited) || input.invited < respondents)) throw new Error("Invited must be a whole number not below respondents.");
  const agreeThreshold = input.agreeThreshold ?? 4;
  if (!Number.isInteger(agreeThreshold) || agreeThreshold < 2 || agreeThreshold > 5) throw new Error("Agreement threshold must be a Likert level from 2 to 5.");
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 200) throw new Error("A survey needs 1-200 outcome items.");
  const types = SURVEY_OUTCOME_TYPES[input.instrument];
  const seen = new Set();
  const items = input.items.map((item) => {
    const key = `${item?.outcomeType}:${item?.outcomeCode}`;
    if (!types.includes(item?.outcomeType) || !allowedOutcomes(item.outcomeType).has(item.outcomeCode) || seen.has(key))
      throw new Error(`${input.instrument} survey items must name distinct ${types.join("/")} outcomes defined for this ${input.instrument === "course_exit" ? "offering" : "program"}.`);
    seen.add(key);
    const counts = item.counts;
    if (!Array.isArray(counts) || counts.length !== 5 || counts.some((n) => !Number.isInteger(n) || n < 0) || counts.reduce((a, b) => a + b, 0) < 1 || counts.reduce((a, b) => a + b, 0) > respondents)
      throw new Error(`Item ${item.outcomeCode} needs five non-negative response counts (levels 1-5) totalling 1..respondents.`);
    return { outcomeType: item.outcomeType, outcomeCode: item.outcomeCode, counts, ...(item.prompt ? { prompt: bounded(item.prompt, 1000, "Survey prompt") } : {}) };
  });
  return { instrument: input.instrument, periodLabel: bounded(input.periodLabel, 100, "Survey period"), collectedOn: input.collectedOn, respondents, invited: input.invited ?? null, agreeThreshold, items, evidenceId: input.evidenceId || null };
}
// Share of responses at or above the agreement threshold, per outcome.
export function surveyOutcomePercentages(survey) {
  const threshold = survey.agreeThreshold ?? survey.agree_threshold ?? 4;
  return (survey.items || []).map((item) => {
    const total = item.counts.reduce((a, b) => a + b, 0);
    const agree = item.counts.slice(threshold - 1).reduce((a, b) => a + b, 0);
    return { outcomeType: item.outcomeType, outcomeCode: item.outcomeCode, responses: total, percentage: total ? (agree / total) * 100 : null };
  });
}

// FR-OBE-REMEDIATION-001
export const REMEDIATION_TRANSITIONS = Object.freeze({ planned: ["in_progress"], in_progress: ["attained", "not_attained"] });
export function validateRemediation(input) {
  if (!UUID.test(String(input?.studentId || ""))) throw new Error("Choose a student of this offering.");
  if (input.dueOn !== undefined && input.dueOn !== null && !isCalendarDate(input.dueOn)) throw new Error("Remediation due date must be a real date in YYYY-MM-DD format.");
  const plan = bounded(input.plan, 4000, "Remediation plan");
  if (plan.length < 5) throw new Error("Describe the remediation plan in at least 5 characters.");
  return { studentId: input.studentId, outcomeCode: bounded(input.outcomeCode, 40, "Outcome code"), plan, dueOn: input.dueOn || null };
}
export function validateRemediationTransition(current, input) {
  if (!REMEDIATION_TRANSITIONS[current]?.includes(input?.state)) throw new Error("Invalid remediation state transition.");
  if (input.state === "in_progress") return { state: "in_progress", reassessedPercentage: null, outcomeNote: null };
  const value = input.reassessedPercentage;
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("Record the re-assessed percentage (0-100).");
  const outcomeNote = bounded(input.outcomeNote, 2000, "Re-assessment note");
  if (outcomeNote.length < 5) throw new Error("Describe the re-assessment in at least 5 characters.");
  return { state: input.state, reassessedPercentage: value, outcomeNote };
}

// FR-OBE-COMMITTEE-001
export const COMMITTEES = Object.freeze(["industrial_advisory_board", "board_of_studies", "departmental_obe_committee", "qec_review", "board_of_faculty", "academic_council", "other"]);
export function validateCommitteeMeeting(input, { outcomeCodes, cqiIds }) {
  if (!COMMITTEES.includes(input?.committee)) throw new Error("Choose a valid committee.");
  if (!isCalendarDate(input.heldOn)) throw new Error("Meeting date must be a real date in YYYY-MM-DD format.");
  const present = input.membersPresent, external = input.externalMembersPresent ?? 0;
  if (!Number.isInteger(present) || present < 1 || present > 500 || !Number.isInteger(external) || external < 0 || external > present)
    throw new Error("Members present must be 1-500 and external members cannot exceed them.");
  if (input.committee === "industrial_advisory_board" && external < 1) throw new Error("An industrial advisory board meeting needs at least one external (industry) member present.");
  if (!Array.isArray(input.decisions) || !input.decisions.length || input.decisions.length > 50) throw new Error("Record 1-50 decisions.");
  const decisions = input.decisions.map((item) => {
    const decision = bounded(item?.decision, 2000, "Decision");
    const codes = item.outcomeCodes === undefined ? [] : item.outcomeCodes;
    if (!Array.isArray(codes) || codes.some((code) => !outcomeCodes.has(code))) throw new Error("Decision outcomes must be PEOs or PLOs of this program.");
    if (item.cqiActionId !== undefined && item.cqiActionId !== null && !cqiIds.has(String(item.cqiActionId))) throw new Error("A decision can link only a CQI action of this program's offerings.");
    return { decision, outcomeCodes: [...new Set(codes)], ...(item.cqiActionId ? { cqiActionId: String(item.cqiActionId) } : {}) };
  });
  return { committee: input.committee, heldOn: input.heldOn, membersPresent: present, externalMembersPresent: external, agenda: bounded(input.agenda, 4000, "Agenda"), decisions, minutesEvidenceId: input.minutesEvidenceId || null };
}

// FR-OBE-PEO-002: PEO attainment evidence. Direct: mean cohort attainment of
// the PLOs mapped to the PEO. Indirect: latest alumni and employer survey
// percentages for the PEO. Reported side by side; the institution judges.
export function peoAttainment(peos, ploResults, surveys) {
  const plo = new Map(ploResults.map((row) => [row.code, row]));
  return (peos || []).map((peo) => {
    const mapped = (peo.ploCodes || []).map((code) => plo.get(code)).filter(Boolean);
    const indirect = {};
    for (const instrument of ["alumni", "employer"]) {
      const latest = surveys.filter((survey) => survey.instrument === instrument).sort((a, b) => String(b.collectedOn).localeCompare(String(a.collectedOn)))
        .map((survey) => ({ survey, item: surveyOutcomePercentages(survey).find((item) => item.outcomeType === "PEO" && item.outcomeCode === peo.code) })).find((row) => row.item);
      indirect[instrument] = latest ? { percentage: latest.item.percentage, responses: latest.item.responses, period: latest.survey.periodLabel } : null;
    }
    return {
      code: peo.code,
      ploCodes: peo.ploCodes || [],
      directFromPlos: mapped.length ? mapped.reduce((sum, row) => sum + row.studentAttainmentPercentage, 0) / mapped.length : null,
      plosWithoutResults: (peo.ploCodes || []).filter((code) => !plo.has(code)),
      indirect,
    };
  });
}
