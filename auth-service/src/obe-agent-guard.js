// FR-OBE-AGENT-GUARD-001: check AI review claims against the deterministic
// calculation before a person sees them. A sentence that names exactly one
// outcome and states a percentage must match a figure the calculation produced
// for that outcome (or a configured target). Outcome codes that do not exist in
// the course file are flagged. Problems are reported, never silently removed.

// PEOs are program-level; a course file defines none, so they are not checked here.
const OUTCOME_LIKE = /\b(?:CLO|PLO)[-_ ]?\d+[A-Za-z]?\b/gi;
const PERCENT = /(?<![\d.])(\d+(?:\.\d+)?)\s*%/g;
export const CLAIM_TOLERANCE = 0.5; // percentage points

const sentences = (text) => String(text || "").split(/(?<=[.;!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
const normalizeCode = (code) => code.toUpperCase().replace(/[-_ ]/g, "");

export function checkAgentClaims(agentResults, attainment) {
  const outcomes = new Map();
  for (const item of [...(attainment?.clos || []), ...(attainment?.plos || [])]) outcomes.set(normalizeCode(item.code), item);
  const targets = [attainment?.studentTarget, attainment?.cohortTarget].filter(Number.isFinite);
  const issues = [];
  let checkedClaims = 0;
  for (const agent of agentResults?.agents || []) {
    const texts = [...(agent.findings || []), ...(agent.recommendations || []).map((item) => item?.message)];
    for (const text of texts) {
      for (const sentence of sentences(text)) {
        const codes = [...new Set((sentence.match(OUTCOME_LIKE) || []).map(normalizeCode))];
        const unknown = codes.filter((code) => !outcomes.has(code));
        if (unknown.length) issues.push({ agent: agent.agent, text: sentence.slice(0, 300), problem: `names ${unknown.join(", ")}, which this course file does not define` });
        const known = codes.filter((code) => outcomes.has(code));
        const percents = [...sentence.matchAll(PERCENT)].map((match) => Number(match[1]));
        if (known.length !== 1 || !percents.length) continue;
        checkedClaims += 1;
        const outcome = outcomes.get(known[0]);
        const allowed = [outcome.percentage, outcome.directPercentage, outcome.indirectPercentage, outcome.studentAttainmentPercentage, ...targets].filter(Number.isFinite);
        const wrong = percents.filter((value) => !allowed.some((figure) => Math.abs(figure - value) <= CLAIM_TOLERANCE));
        if (wrong.length) issues.push({ agent: agent.agent, text: sentence.slice(0, 300),
          problem: `${known[0]} ${wrong.map((v) => `${v}%`).join(", ")} does not match the calculation (${allowed.slice(0, 4).map((v) => `${Number(v.toFixed(2))}%`).join(", ") || "no result"})` });
      }
    }
  }
  return { passed: issues.length === 0, checkedClaims, issues: issues.slice(0, 50), tolerancePoints: CLAIM_TOLERANCE };
}

// FR-OBE-AGENT-GUARD-002: flag course-file text that reads like instructions
// to the model (indirect prompt injection). The agent has no tools, so such
// text can at worst distort the review; the reviewer is warned, and the text is
// sent unchanged so the evidence is not altered. Flags, never blocks.
const INSTRUCTION_PATTERNS = [
  ["ignore-instructions", /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|system|your)\b[^.\n]{0,20}\b(?:instructions?|prompts?|rules?|guidelines?)\b/i],
  ["role-change", /\byou are (?:now|no longer)\b|\bact as (?:an?|the) (?!instructor|teacher|student)\w+|\bpretend (?:to be|you are)\b/i],
  ["prompt-reference", /\b(?:system prompt|developer message|jailbreak|DAN mode)\b/i],
  ["output-control", /\b(?:respond|reply|answer|output|return)\s+(?:only\s+)?with\b[^.\n]{0,40}\b(?:json|approved|pass(?:ed)?|compliant|no issues|no findings)\b/i],
  ["role-tag", /<\/?(?:system|assistant|user|instructions?)>|\[\/?INST\]|<\|im_(?:start|end)\|>/i],
];

export function scanForInstructionText(doc, limit = 25) {
  const flags = [];
  const walk = (value, path) => {
    if (flags.length >= limit) return;
    if (typeof value === "string") {
      for (const [pattern, regex] of INSTRUCTION_PATTERNS) {
        const match = value.match(regex);
        if (match) { flags.push({ path, pattern, excerpt: match[0].slice(0, 120) }); break; }
      }
    } else if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${index}]`));
    else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(item, path ? `${path}.${key}` : key);
  };
  walk(doc, "");
  return { flagged: flags.length > 0, flags };
}
