// One learning taxonomy for every OBE layer (course specification, course file,
// questions). Cognitive: revised Bloom C1-C6. Affective: Krathwohl A1-A5.
// Psychomotor: Simpson P1-P7, a superset of Dave's P1-P5, because PEC-accredited
// programs use both; the institution chooses which levels it actually adopts.
export const OBE_DOMAINS = Object.freeze(["cognitive", "psychomotor", "affective"]);
const DOMAIN_PREFIX = Object.freeze({ cognitive: "C", psychomotor: "P", affective: "A" });
const LEVEL_COUNT = Object.freeze({ C: 6, P: 7, A: 5 });

export const OBE_TAXONOMY_LEVELS = Object.freeze(
  Object.entries(LEVEL_COUNT).flatMap(([prefix, count]) => Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`)),
);
const LEVEL_SET = new Set(OBE_TAXONOMY_LEVELS);

export const isTaxonomyLevel = (value) => LEVEL_SET.has(value);
export const isObeDomain = (value) => OBE_DOMAINS.includes(value);
export const levelMatchesDomain = (level, domain) => isTaxonomyLevel(level) && isObeDomain(domain) && level[0] === DOMAIN_PREFIX[domain];

// FR-OBE-SPEC-003: a question is evidence for a CLO only when it is in the CLO's
// domain and at or above the CLO's level (a C1 recall question cannot show a C5
// evaluation outcome). Returns an error message, or null when acceptable or
// when either level is not declared.
export function questionLevelProblem(questionLevel, cloLevel) {
  if (!questionLevel || !cloLevel || !isTaxonomyLevel(questionLevel) || !isTaxonomyLevel(cloLevel)) return null;
  if (questionLevel[0] !== cloLevel[0]) return `level ${questionLevel} is not in the domain of its CLO level ${cloLevel}`;
  if (Number(questionLevel.slice(1)) < Number(cloLevel.slice(1))) return `level ${questionLevel} is below its CLO level ${cloLevel}`;
  return null;
}
