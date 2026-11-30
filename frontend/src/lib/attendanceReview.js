// Presentation rules for the teacher attendance review (FR-ATTEND-LIFECYCLE-003).
// The server stays authoritative; these helpers only describe and pre-check.

export const ATTENDANCE_STATUSES = [
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
  { value: 'excused', label: 'Excused' },
];
export const REASON_REQUIRED_STATUSES = new Set(['late', 'excused']);
// Mirrors auth-service attendance-session-policy.js (FR-ATTEND-OVERRIDE-008).
export const MAX_ATTENDANCE_REASON_LENGTH = 500;

/**
 * Same rule the server enforces: only a status the teacher changed needs a
 * reason, when it becomes late/excused, or present without a camera live match.
 * A system-drafted late (unchanged) does not.
 */
export function reasonRequiredFor(student) {
  if (!student || student.status === student.originalStatus) return false;
  return REASON_REQUIRED_STATUSES.has(student.status)
    || (student.status === 'present' && student.evidenceStatus !== 'live_match');
}

/** Cosine similarity is a score, not a probability: show it as one. */
export function formatSimilarity(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : null;
}

export function acceptedByCamera(student) {
  return student?.evidenceStatus === 'live_match';
}

/** Human description of the camera evidence for one roster row. */
export function evidenceLabel(student, formatTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), { pendingSightings = 0 } = {}) {
  if (acceptedByCamera(student)) {
    const parts = ['Accepted live match'];
    if (student.firstSeenAt) parts.push(`first seen ${formatTime(student.firstSeenAt)}`);
    const score = formatSimilarity(student.bestSimilarity);
    if (score) parts.push(`best similarity ${score}`);
    return parts.join(' · ');
  }
  if (reviewerConfirmed(student)) {
    const parts = ['Camera saw a possible match — confirmed by a reviewer'];
    if (student.firstSeenAt) parts.push(`seen ${formatTime(student.firstSeenAt)}`);
    return `${parts.join(' · ')}. Check before you submit.`;
  }
  if (student?.evidenceStatus === 'manual') return 'Set manually by a reviewer';
  // FR-ATTEND-EVIDENCE-011 (SQA D12): the camera could not have recognized this student.
  if (student?.evidenceStatus === 'face_unavailable') {
    return 'No face enrollment on file — the camera cannot recognize this student; needs your decision';
  }
  if (pendingSightings > 0) {
    return 'Not matched automatically — the room camera logged possible matches that need review (see camera sightings)';
  }
  return 'Not accepted by the camera — needs your decision';
}

/**
 * Room-camera evidence a security reviewer confirmed (FR-ATTEND-EDGE-REVIEW-001).
 * Stored as evidence_status 'uncertain': human-confirmed, not an automatic live match.
 */
export function reviewerConfirmed(student) {
  return student?.evidenceStatus === 'uncertain';
}

const SIGHTING_OUTCOMES = {
  review: 'Possible match — needs review',
  spoof_suspected: 'Spoof suspected — not counted',
};

/** Text description of one pending room-camera sighting; never color-only. */
export function sightingLabel(sighting, formatTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) {
  const parts = [SIGHTING_OUTCOMES[sighting?.outcome] || 'Unconfirmed sighting'];
  if (sighting?.display_name) parts.push(sighting.display_name);
  else if (sighting?.candidate_name) parts.push(`possibly ${sighting.candidate_name} (not confirmed)`);
  else parts.push('person not identified');
  if (sighting?.captured_at) parts.push(formatTime(sighting.captured_at));
  return parts.join(' · ');
}

export function sightingsSummary(data) {
  const possible = data?.possible_matches ?? 0;
  const spoof = data?.spoof_suspected ?? 0;
  if (!possible && !spoof) return '';
  const items = [];
  if (possible) items.push(`${possible} possible match${possible === 1 ? '' : 'es'} awaiting a security reviewer`);
  if (spoof) items.push(`${spoof} spoof-suspected sighting${spoof === 1 ? '' : 's'} (never counted as present)`);
  return `The room camera saw faces it could not accept: ${items.join('; ')}. Decide these students yourself or ask an administrator to review the camera events.`;
}

/**
 * Read-only pending room-camera sightings for a session the teacher owns.
 * Dependencies are injected so this module stays free of auth/runtime imports.
 */
export async function fetchCameraSightings(sessionId, { apiUrl, getToken, fetchImpl = fetch, signal } = {}) {
  const token = await getToken();
  const response = await fetchImpl(`${apiUrl}/attendance/sessions/${encodeURIComponent(sessionId)}/camera-sightings`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    signal,
  });
  if (!response.ok) {
    const error = new Error(response.status === 403 || response.status === 404
      ? 'Camera sightings are not available for this class.'
      : 'Camera sightings could not be loaded. Attendance review still works.');
    error.status = response.status;
    throw error;
  }
  return response.json();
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
  const missing = students.filter((student) => reasonRequiredFor(student) && !student.reason?.trim());
  if (missing.length) {
    return `Add a reason for ${missing.length} student(s) you marked late, excused, or present without a camera match.`;
  }
  const tooLong = students.filter((student) => (student.reason?.trim().length || 0) > MAX_ATTENDANCE_REASON_LENGTH);
  if (tooLong.length) return `Shorten the reason for ${tooLong.length} student(s) to ${MAX_ATTENDANCE_REASON_LENGTH} characters or fewer.`;
  if (students.some((student) => !ATTENDANCE_STATUSES.some((option) => option.value === student.status))) {
    return 'Choose an attendance status for every student.';
  }
  return null;
}

/** Remembers which roster identities the camera accepted during this panel session. */
/**
 * Accepted-so-far list: key -> { name, at }. Keyed by person_id so two students
 * who share a name both appear (SQA D14); a response without person_id falls
 * back to the name.
 */
export function mergeAcceptedFaces(previous, predictions = []) {
  const next = new Map(previous);
  for (const face of predictions) {
    const key = face?.person_id || face?.name;
    if (face?.matched && face?.liveness?.status === 'live' && face.name && key && !next.has(key)) {
      next.set(key, { name: face.name, at: Date.now() });
    }
  }
  return next;
}
