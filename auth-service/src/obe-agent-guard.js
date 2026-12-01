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
