// Course-file artifact helpers (mirror auth-service/src/obe.js FR-OBE-FILE-001).
export const SAMPLE_SCRIPT_BANDS = Object.freeze(["best", "average", "worst"]);
export const assessmentKeys = (doc) => [...new Set((doc?.questions || []).map((q) => q.assessmentType || q.code).filter(Boolean))];

// Replace (or clear, when evidenceId is empty) the entry for one slot.
export function setArtifact(list, slot, evidenceId) {
  const same = (item) => item.assessment === slot.assessment && (slot.band === undefined || item.band === slot.band);
  const rest = (list || []).filter((item) => !same(item));
  return evidenceId ? [...rest, { ...slot, evidenceId }] : rest;
}
