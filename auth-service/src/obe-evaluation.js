const FORBIDDEN_KEYS = new Set(["studentId", "student_id", "registrationNumber", "registration_number", "studentName", "email"]);

function walk(value) {
  if (Array.isArray(value)) return value.forEach(walk);
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error("Evaluation evidence contains a prohibited student identifier.");
    walk(child);
  }
}

export function validateEvaluationPayload(payload) {
  if (!payload || typeof payload !== "object") throw new Error("A sanitized workflow snapshot is required.");
  walk(payload);
  if (!payload.document || !Array.isArray(payload.document.marks) || payload.document.marks.length)
    throw new Error("Evaluation cases must contain an empty marks array.");
  if (!payload.document.marksSummary?.individualRecordsWithheld || !Number.isInteger(payload.rosterSize))
    throw new Error("Evaluation cases require aggregate-only evidence metadata.");
  return payload;
}

export function validateEvaluationExpectations(input) {
  const requiredAgents = Array.isArray(input?.requiredAgents) ? [...new Set(input.requiredAgents.map(String))].slice(0, 10) : [];
  const requiredEvidenceIds = Array.isArray(input?.requiredEvidenceIds) ? [...new Set(input.requiredEvidenceIds.map(String))].slice(0, 50) : [];
  const maxFindings = Number(input?.maxFindings);
  if (!Number.isInteger(maxFindings) || maxFindings < 0 || maxFindings > 100) throw new Error("Maximum findings must be an integer from 0 to 100.");
  if (requiredAgents.some((agent) => !["evidence", "quality_assurance", "continuous_improvement", "accreditation"].includes(agent))) throw new Error("Evaluation contains an unknown required agent.");
  return { verificationPassed: input?.verificationPassed !== false, maxFindings, requiredAgents, requiredEvidenceIds };
}

export function evaluateAgentResult(result, expectations) {
  const failures = [];
  if (Boolean(result.verification?.passed) !== expectations.verificationPassed) failures.push("Verification outcome did not match the approved expectation.");
  const agents = new Map((result.agents || []).map((agent) => [agent.agent, agent]));
  for (const role of expectations.requiredAgents) if (!agents.has(role) || agents.get(role).status === "not_requested") failures.push(`Required agent ${role} did not complete.`);
  const findingCount = (result.agents || []).reduce((sum, agent) => sum + (agent.findings?.length || 0), 0);
  if (findingCount > expectations.maxFindings) failures.push(`Finding count ${findingCount} exceeded approved maximum ${expectations.maxFindings}.`);
  const citations = new Set((result.agents || []).flatMap((agent) => agent.evidenceIds || []));
  for (const evidenceId of expectations.requiredEvidenceIds) if (!citations.has(evidenceId)) failures.push(`Required evidence citation ${evidenceId} was missing.`);
  return { passed: failures.length === 0, failures, summary: { findingCount, completedAgents: [...agents.keys()], verificationPassed: Boolean(result.verification?.passed) } };
}
