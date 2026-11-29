import { isObeDomain, isTaxonomyLevel, levelMatchesDomain } from "./obe-taxonomy.js";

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

export function validateProgramVersion(input) {
  const peos = uniqueCodes(input?.peos, "PEO");
  const plos = uniqueCodes(input?.plos, "PLO").map((plo, index) => {
    const domain = input.plos[index].domain;
    // An omitted domain defaults to cognitive; a misspelt one is an error, not a silent rewrite.
    if (domain !== undefined && domain !== null && domain !== "" && !isObeDomain(domain))
      throw new Error(`PLO ${plo.code} has an unknown learning domain; use cognitive, psychomotor or affective.`);
    return { ...plo, domain: domain || "cognitive" };
  });
  if (!isCalendarDate(input?.effectiveFrom)) throw new Error("A valid effective date is required.");
  const curriculum = Array.isArray(input?.curriculum) ? input.curriculum : [];
  if (curriculum.length > 500 || curriculum.some((row) => !CODE.test(row?.courseCode || "") || !Number.isFinite(row?.creditHours) || row.creditHours <= 0 || row.creditHours > 12))
    throw new Error("Curriculum rows require a course code and valid credit hours.");
  return { effectiveFrom: input.effectiveFrom, source: bounded(input.source, 2000, "Approved source"), peos, plos, curriculum };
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
    return { ...clo, domain: source.domain, taxonomyLevel: source.taxonomyLevel, mappings, teachingMethods: (source.teachingMethods || []).slice(0, 20).map(String) };
  });
  if (!clos.length) throw new Error("At least one CLO is required.");
  const outline = bounded(input?.outline, 40000, "Course outline");
  return { outline, clos, weeklyPlan: validateWeeklyPlan(input.weeklyPlan), assessmentBlueprint: validateBlueprint(input.assessmentBlueprint, new Set(clos.map((clo) => clo.code))) };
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
      (row.weight !== undefined && (!Number.isFinite(row.weight) || row.weight <= 0)) ||
      (row.text !== undefined && (typeof row.text !== "string" || row.text.length > 5000))
    )
      throw new Error("Each assessment blueprint item needs a unique code, a CLO from this specification, a positive maximum and a recognised taxonomy level.");
    codes.add(row.code);
    const item = { code: row.code, clo: row.clo, maximum: row.maximum };
    for (const key of ["taxonomyLevel", "assessmentType", "weight", "text"]) if (row[key] !== undefined && row[key] !== "") item[key] = row[key];
    return item;
  });
}

function boundedObject(value, label, maxLength = 10000) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value) || JSON.stringify(value).length > maxLength)
    throw new Error(`${label} must be an object of at most ${maxLength} characters.`);
  return value;
}

export function validateEvidence(input) {
  const types = new Set(["course_outline", "assessment", "rubric", "moderation", "result", "minutes", "cqi", "other"]);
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
