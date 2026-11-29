import { calculateAttainment, OBE_CALCULATION_VERSION, scrutinize, validateObe } from "./obe.js";

export const OBE_AGENT_VERSION = "obe-agents-v1";
export const OBE_WORKFLOW_TYPES = Object.freeze([
  "course_review",
  "accreditation_review",
]);

const recommendation = (code, message, evidenceIds) => ({
  code,
  message,
  evidenceIds,
  requiresHumanApproval: true,
});

export function runObeAgents({ document, roster = [], rosterSize, file, policy, accreditationReferences = [], workflowType }) {
  validateObe(document);
  if (!OBE_WORKFLOW_TYPES.includes(workflowType))
    throw new Error("Unsupported OBE agent workflow.");
  if (!file?.id || !Number.isInteger(file.revision) || file.revision < 1)
    throw new Error("A saved OBE course file is required.");

  const studentIds = roster.map((student) => student.id);
  const effectiveRosterSize = Number.isInteger(rosterSize) ? rosterSize : roster.length;
  const attainment = document.attainment || calculateAttainment(document, studentIds);
  const checks = scrutinize(document);
  const evidenceIds = [`obe-file:${file.id}:revision:${file.revision}`];
  if (policy?.id) evidenceIds.push(`policy:${policy.id}:version:${policy.version}`);
  for (const reference of accreditationReferences)
    if (reference?.id) evidenceIds.push(`accreditation-reference:${reference.id}:version:${reference.versionLabel}`);

  const evidenceAgent = {
    agent: "evidence",
    status: "completed",
    evidenceIds,
    facts: {
      courseFileState: file.state,
      sourceRevision: file.revision,
      rosterSize: effectiveRosterSize,
      calculationComplete: attainment.complete,
      policyVersion: policy?.version ?? null,
    },
  };

  const findings = [];
  if (!document.outline.trim()) findings.push("Course outline is missing.");
  if (!document.plos.length) findings.push("No PLO is defined.");
  if (!effectiveRosterSize) findings.push("The course roster is empty.");
  if (!attainment.complete) findings.push("Attainment evidence is incomplete.");
  if (checks.unassessedClos.length)
    findings.push(`Unassessed CLOs: ${checks.unassessedClos.join(", ")}.`);
  if (checks.unmappedClos.length)
    findings.push(`CLOs without PLO mappings: ${checks.unmappedClos.join(", ")}.`);
  const qaAgent = {
    agent: "quality_assurance",
    status: "completed",
    findings,
    passed: findings.length === 0,
    evidenceIds,
  };

  const actions = [];
  for (const clo of attainment.clos) {
    if (clo.attained === false)
      actions.push(
        recommendation(
          `IMPROVE_${clo.code}`,
          `Review teaching and assessment evidence for ${clo.code}; recorded cohort attainment is ${clo.percentage.toFixed(2)}%.`,
          evidenceIds,
        ),
      );
  }
  if (!actions.length && !qaAgent.passed)
    actions.push(
      recommendation(
        "COMPLETE_EVIDENCE",
        "Resolve the structural evidence findings before academic approval.",
        evidenceIds,
      ),
    );
  const improvementAgent = {
    agent: "continuous_improvement",
    status: "completed",
    recommendations: actions,
    evidenceIds,
  };

  const accreditationGaps = [
    ...findings,
    ...(policy?.id
      ? []
      : ["No versioned institutional academic policy is assigned."]),
    ...attainment.clos
      .filter((outcome) => outcome.attained === false)
      .map((outcome) => `${outcome.code} is below the approved CLO target.`),
    ...attainment.plos
      .filter((outcome) => outcome.attained === false)
      .map((outcome) => `${outcome.code} is below the approved PLO target.`),
    ...(file.state === "approved" ? [] : ["The source course file is not approved."]),
    ...(workflowType === "accreditation_review" && !accreditationReferences.length
      ? ["No institution-approved accreditation reference is available for this review."]
      : []),
  ];
  const accreditationAgent = {
    agent: "accreditation",
    status: workflowType === "accreditation_review" ? "completed" : "not_requested",
    evidenceIds,
    readiness:
      workflowType === "accreditation_review"
        ? accreditationGaps.length === 0
          ? "ready_for_human_review"
          : "evidence_gap"
        : null,
    gaps: workflowType === "accreditation_review" ? accreditationGaps : [],
    note:
      workflowType === "accreditation_review"
        ? "This is an evidence-readiness check, not HEC or PEC certification."
        : null,
  };

  return {
    version: OBE_AGENT_VERSION,
    promptVersion: "deterministic-test-v1",
    modelProvider: "deterministic_test",
    model: null,
    calculationVersion: OBE_CALCULATION_VERSION,
    policyVersion: policy?.version ?? null,
    workflowType,
    generatedAt: new Date().toISOString(),
    agents: [evidenceAgent, qaAgent, improvementAgent, accreditationAgent],
    verification: { passed: true, unsupportedAgents: [], contradictions: [], requiresHumanReview: true },
    summary: {
      qaPassed: qaAgent.passed,
      recommendationCount: actions.length,
      requiresHumanApproval: true,
    },
  };
}

export function decideWorkflow(currentState, decision, reason) {
  if (currentState !== "awaiting_review")
    throw new Error("This workflow was already reviewed.");
  if (!["approve", "reject"].includes(decision))
    throw new Error("Decision must be approve or reject.");
  if (typeof reason !== "string" || !reason.trim() || reason.length > 2000)
    throw new Error("A bounded review reason is required.");
  return decision === "approve" ? "approved" : "rejected";
}
