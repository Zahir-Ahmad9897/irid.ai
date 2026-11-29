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
