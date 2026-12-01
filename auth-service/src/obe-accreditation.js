// PEC accreditation vocabularies (PEC Manual of Accreditation 2019, which
// adopts the Washington Accord graduate attribute profile). Codes only; the
// institution supplies descriptions. Confirm against the manual in force.
const series = (prefix, count) => Object.freeze(Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`));
export const GRADUATE_ATTRIBUTES = series("GA", 12); // 12 PEC graduate attributes
export const KNOWLEDGE_PROFILE = series("WK", 8); // WK1-WK8 knowledge profile
export const PROBLEM_ATTRIBUTES = series("WP", 7); // WP1-WP7 complex problem attributes
export const ACTIVITY_ATTRIBUTES = series("EA", 5); // EA1-EA5 complex activity attributes

function codeList(value, allowed, label) {
  if (!Array.isArray(value) || value.length > allowed.length || new Set(value).size !== value.length || value.some((item) => !allowed.includes(item)))
    throw new Error(`${label} must be distinct codes from ${allowed[0]}-${allowed.at(-1)}.`);
  return [...value].sort((a, b) => allowed.indexOf(a) - allowed.indexOf(b));
}

export function validateKnowledgeProfile(value, label) {
  return value === undefined ? undefined : codeList(value, KNOWLEDGE_PROFILE, `${label} knowledge profile`);
}

// FR-OBE-CEP-001: a complex engineering problem has WP1 (depth of knowledge)
// and at least one of WP2-WP7; complex activities name at least one EA.
export function validateComplexProblem(value, label) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} complex problem must be an object.`);
  const wp = codeList(value.wp || [], PROBLEM_ATTRIBUTES, `${label} problem attributes`);
  const ea = codeList(value.ea || [], ACTIVITY_ATTRIBUTES, `${label} activity attributes`);
  if (!wp.includes("WP1") || wp.length < 2)
    throw new Error(`${label} is a complex engineering problem only with WP1 and at least one of WP2-WP7.`);
  return ea.length ? { wp, ea } : { wp };
}

export function validateGraduateAttribute(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  if (!GRADUATE_ATTRIBUTES.includes(value)) throw new Error(`${label} graduate attribute must be one of GA1-GA12.`);
  return value;
}
