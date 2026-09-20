const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const DOMAINS = new Set(["cognitive", "psychomotor", "affective"]);
const LEVELS = new Set(["C1", "C2", "C3", "C4", "C5", "C6", "P1", "P2", "P3", "P4", "P5", "A1", "A2", "A3", "A4", "A5"]);
const MAPPING_STRENGTHS = new Set([1, 2, 3]);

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
  const plos = uniqueCodes(input?.plos, "PLO").map((plo, index) => ({
    ...plo,
    domain: DOMAINS.has(input.plos[index].domain) ? input.plos[index].domain : "cognitive",
  }));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input?.effectiveFrom || "")) throw new Error("A valid effective date is required.");
  const curriculum = Array.isArray(input?.curriculum) ? input.curriculum : [];
  if (curriculum.length > 500 || curriculum.some((row) => !CODE.test(row?.courseCode || "") || !Number.isFinite(row?.creditHours) || row.creditHours <= 0 || row.creditHours > 12))
    throw new Error("Curriculum rows require a course code and valid credit hours.");
  return { effectiveFrom: input.effectiveFrom, source: bounded(input.source, 2000, "Approved source"), peos, plos, curriculum };
}

export function validateCourseSpecification(input, allowedPlos = []) {
  const plos = new Set(allowedPlos);
  const clos = uniqueCodes(input?.clos, "CLO").map((clo, index) => {
    const source = input.clos[index];
    if (!DOMAINS.has(source.domain) || !LEVELS.has(source.taxonomyLevel)) throw new Error("Every CLO needs a valid domain and taxonomy level.");
    if (!Array.isArray(source.mappings) || !source.mappings.length || source.mappings.some((m) => !plos.has(m.ploCode) || !MAPPING_STRENGTHS.has(m.strength)))
      throw new Error("Every CLO must map to an approved PLO with strength 1, 2, or 3.");
    return { ...clo, domain: source.domain, taxonomyLevel: source.taxonomyLevel, mappings: source.mappings, teachingMethods: (source.teachingMethods || []).slice(0, 20).map(String) };
  });
  if (!clos.length) throw new Error("At least one CLO is required.");
  const outline = bounded(input?.outline, 40000, "Course outline");
  return { outline, clos, weeklyPlan: (input.weeklyPlan || []).slice(0, 100), assessmentBlueprint: (input.assessmentBlueprint || []).slice(0, 500) };
}

export function validateEvidence(input) {
  const types = new Set(["course_outline", "assessment", "rubric", "moderation", "result", "minutes", "cqi", "other"]);
  if (!types.has(input?.evidenceType)) throw new Error("Choose a valid evidence type.");
  if (input.contentHash && !/^[a-fA-F0-9]{64}$/.test(input.contentHash)) throw new Error("Evidence hash must be SHA-256 hexadecimal.");
  return { evidenceType: input.evidenceType, title: bounded(input.title, 200, "Evidence title"), reference: bounded(input.reference, 2000, "Evidence reference"), contentHash: input.contentHash || null, metadata: input.metadata && typeof input.metadata === "object" ? input.metadata : {} };
}

export function validateCqi(input) {
  return {
    outcomeCode: bounded(input?.outcomeCode, 40, "Outcome code"),
    rootCause: bounded(input?.rootCause, 4000, "Root cause"),
    action: bounded(input?.action, 4000, "Improvement action"),
    successMeasure: bounded(input?.successMeasure, 2000, "Success measure"),
    dueOn: input?.dueOn || null,
    baseline: input?.baseline && typeof input.baseline === "object" ? input.baseline : {},
    evidenceIds: Array.isArray(input?.evidenceIds) ? input.evidenceIds.slice(0, 100) : [],
  };
}

export function validateModeration(input) {
  if (!["pre_assessment", "post_assessment"].includes(input?.stage)) throw new Error("Choose a valid moderation stage.");
  if (!["approved", "changes_requested"].includes(input?.decision)) throw new Error("Choose a valid moderation decision.");
  return { stage: input.stage, decision: input.decision, reason: bounded(input.reason, 4000, "Moderation reason"), checklist: input.checklist && typeof input.checklist === "object" ? input.checklist : {} };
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
