// OBE setup forms (docs/obe/01-program-setup.md, 02-course-specification.md).
// Forms hold rows of plain values; these functions turn them into the API
// payloads. The server validates again and stays the authority.

export const OBE_DOMAINS = Object.freeze(["cognitive", "psychomotor", "affective"]);
const LEVEL_COUNT = Object.freeze({ cognitive: ["C", 6], psychomotor: ["P", 7], affective: ["A", 5] });
// Mirrors auth-service/src/obe-taxonomy.js.
export const levelsFor = (domain) => {
  const [prefix, count] = LEVEL_COUNT[domain] || LEVEL_COUNT.cognitive;
  return Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
};
// Mirrors auth-service/src/obe-accreditation.js.
const series = (prefix, count) => Object.freeze(Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`));
export const GRADUATE_ATTRIBUTES = series("GA", 12);
export const KNOWLEDGE_PROFILE = series("WK", 8);
export const PROBLEM_ATTRIBUTES = series("WP", 7);
export const ACTIVITY_ATTRIBUTES = series("EA", 5);

export const blankRow = {
  peo: () => ({ code: "", description: "", ploCodes: [] }),
  plo: () => ({ code: "", description: "", domain: "cognitive", graduateAttribute: "" }),
  curriculum: () => ({ courseCode: "", creditHours: "" }),
  clo: () => ({ code: "", description: "", domain: "cognitive", taxonomyLevel: "C1", plos: {}, knowledgeProfile: [] }),
  week: (week = 1) => ({ week: String(week), topic: "" }),
  blueprint: () => ({ code: "", assessmentType: "", clo: "", maximum: "", taxonomyLevel: "", weight: "", wp: [], ea: [] }),
};

const text = (value) => (value === undefined || value === null ? "" : String(value).trim());
const FIELD_NAMES = Object.freeze({ code: "code", description: "description", courseCode: "course", creditHours: "credit hours",
  domain: "domain", taxonomyLevel: "level", ploCode: "PLO", strength: "strength", week: "week", topic: "topic", clo: "CLO", maximum: "max marks" });
// A row counts as empty when none of its typed-in fields (`entered`) has a
// value; defaults such as domain "cognitive" or the next week number do not
// make a row filled. A started row must have every required field.
function rows(list, required, label, entered = required) {
  return (list || []).filter((row) => entered.some((key) => text(row[key]))).map((row, index) => {
    const missing = required.filter((key) => !text(row[key]));
    if (missing.length) throw new Error(`${label} row ${index + 1}: fill in ${missing.map((key) => FIELD_NAMES[key] || key).join(", ")}.`);
    return row;
  });
}
const number = (value, label) => {
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(`${label} must be a number.`);
  return result;
};

export function programVersionPayload(form) {
  const plos = rows(form.plos, ["code", "description"], "PLO").map((row) => ({
    code: text(row.code), description: text(row.description), domain: row.domain || "cognitive",
    ...(text(row.graduateAttribute) ? { graduateAttribute: text(row.graduateAttribute) } : {}),
  }));
  const peos = rows(form.peos, ["code", "description"], "PEO").map((row) => ({
    code: text(row.code), description: text(row.description),
    ...(row.ploCodes?.length ? { ploCodes: [...row.ploCodes] } : {}),
  }));
  const curriculum = rows(form.curriculum, ["courseCode", "creditHours"], "Curriculum")
    .map((row, index) => ({ courseCode: text(row.courseCode), creditHours: number(row.creditHours, `Curriculum row ${index + 1} credit hours`) }));
  return {
    effectiveFrom: form.effectiveFrom,
    source: text(form.source),
    accreditationBody: form.accreditationBody || "other",
    ...(text(form.mission) ? { mission: text(form.mission) } : {}),
    peos, plos, curriculum,
  };
}

export function courseSpecificationPayload(form) {
  const clos = rows(form.clos, ["code", "description", "domain", "taxonomyLevel"], "CLO", ["code", "description"]).map((row, index) => {
    const mappings = Object.entries(row.plos || {}).filter(([, strength]) => strength).map(([ploCode, strength]) => ({ ploCode, strength: Number(strength) }));
    if (!mappings.length) throw new Error(`CLO row ${index + 1}: tick at least one PLO.`);
    return {
      code: text(row.code), description: text(row.description), domain: row.domain, taxonomyLevel: row.taxonomyLevel, mappings, teachingMethods: [],
      ...(row.knowledgeProfile?.length ? { knowledgeProfile: [...row.knowledgeProfile] } : {}),
    };
  });
  const weeklyPlan = rows(form.weeklyPlan, ["week", "topic"], "Weekly plan", ["topic"])
    .map((row, index) => ({ week: number(row.week, `Week row ${index + 1}`), topic: text(row.topic) }));
  const assessmentBlueprint = rows(form.assessmentBlueprint, ["code", "clo", "maximum"], "Assessment", ["code", "clo", "maximum", "assessmentType", "weight"]).map((row, index) => ({
    code: text(row.code), clo: row.clo, maximum: number(row.maximum, `Assessment row ${index + 1} maximum`),
    ...(text(row.assessmentType) ? { assessmentType: text(row.assessmentType) } : {}),
    ...(text(row.taxonomyLevel) ? { taxonomyLevel: row.taxonomyLevel } : {}),
    ...(text(row.weight) ? { weight: number(row.weight, `Assessment row ${index + 1} weight`) } : {}),
    ...(row.wp?.length ? { complexProblem: { wp: [...row.wp], ...(row.ea?.length ? { ea: [...row.ea] } : {}) } } : {}),
  }));
  return { outline: text(form.outline), clos, weeklyPlan, assessmentBlueprint };
}

// Template CLO line "code | description | domain | level | PLO | strength" -> CLO row.
export const cloRowFromTemplate = (row) => ({ code: row.code, description: row.description, domain: row.domain, taxonomyLevel: row.taxonomyLevel,
  plos: row.ploCode ? { [row.ploCode]: row.strength || "3" } : {}, knowledgeProfile: [] });

// "a | b | c" template lines -> row objects with the given keys.
export function rowsFromLines(lines, keys) {
  return String(lines || "").split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const values = line.split("|").map((value) => value.trim());
    return Object.fromEntries(keys.map((key, index) => [key, values[index] ?? ""]));
  });
}

// Query string for program reports; empty values are left out.
export function programReportQuery({ programVersionId, intakeYear, target, studentTarget, minCourses } = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ programVersionId, intakeYear, target, studentTarget, minCourses }))
    if (value !== undefined && value !== null && String(value).trim() !== "") params.set(key, String(value).trim());
  const result = params.toString();
  return result ? `?${result}` : "";
}
