// Presentation rules for the teacher attendance review (FR-ATTEND-LIFECYCLE-003).
// The server stays authoritative; these helpers only describe and pre-check.

export const ATTENDANCE_STATUSES = [
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
  { value: 'excused', label: 'Excused' },
];
export const REASON_REQUIRED_STATUSES = new Set(['late', 'excused']);

/** Cosine similarity is a score, not a probability: show it as one. */
export function formatSimilarity(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : null;
}

export function acceptedByCamera(student) {
  return student?.evidenceStatus === 'live_match';
}

/** Human description of the camera evidence for one roster row. */
export function evidenceLabel(student, formatTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) {
  if (acceptedByCamera(student)) {
    const parts = ['Accepted live match'];
    if (student.firstSeenAt) parts.push(`first seen ${formatTime(student.firstSeenAt)}`);
    const score = formatSimilarity(student.bestSimilarity);
    if (score) parts.push(`best similarity ${score}`);
    return parts.join(' · ');
  }
  if (student?.evidenceStatus === 'manual') return 'Set manually by a reviewer';
  return 'Not accepted by the camera — needs your decision';
}

export function reviewSummary(students = []) {
  const count = (status) => students.filter((student) => student.status === status).length;
  return {
    total: students.length,
    present: count('present'),
    late: count('late'),
    absent: count('absent'),
    excused: count('excused'),
    needsDecision: students.filter((student) => !acceptedByCamera(student)).length,
  };
}

/** Client pre-check before submit; returns a message or null. */
export function reviewBlocker(students = []) {
  if (!students.length) return 'This class roster is empty.';
  const missing = students.filter((student) => REASON_REQUIRED_STATUSES.has(student.status) && !student.reason?.trim());
  if (missing.length) return `Add a reason for ${missing.length} late or excused student(s) before saving.`;
  if (students.some((student) => !ATTENDANCE_STATUSES.some((option) => option.value === student.status))) {
    return 'Choose an attendance status for every student.';
  }
  return null;
}

/** Remembers which roster identities the camera accepted during this panel session. */
export function mergeAcceptedFaces(previous, predictions = []) {
  const next = new Map(previous);
  for (const face of predictions) {
    if (face?.matched && face?.liveness?.status === 'live' && face.name && !next.has(face.name)) {
      next.set(face.name, Date.now());
    }
  }
  return next;
}
