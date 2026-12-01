// FR-OBE-AGENT-PRIV-002: remove personal data from free text before a course
// file leaves the trusted auth service for the AI review. Structured student
// data is already removed by minimizeObeEvidenceForAgents; this covers what a
// teacher may have typed into outlines, feedback, CQI text, rubrics or topics.
// Every string except identifier fields (STRUCTURAL_KEYS) is scrubbed, so
// codes, dates and evidence IDs are never altered.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Pakistani CNIC: 12345-1234567-1 (dashes optional).
const NATIONAL_ID = /(?<!\d)\d{5}-?\d{7}-?\d(?!\d)/g;
// Pakistani mobile (03XX-XXXXXXX, +92 3XX XXXXXXX) and other "+country" numbers.
const PHONE = /(?<![\d+])(?:(?:\+92|0092|0)[\s-]?3\d{2}[\s-]?\d{7}|\+\d{1,3}[\s-]?\d(?:[\s-]?\d){7,12})(?!\d)/g;

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Scrubber for one roster. Student names and registration numbers (3+
 * characters, case-insensitive, whole words) become "[student]"; emails,
 * national ID numbers and phone numbers become "[email]", "[id-number]", "[phone]".
 */
export function createScrubber(roster = []) {
  const identities = [...new Set(roster.flatMap((student) => [student.name, student.registration_number, student.registrationNumber])
    .filter((value) => typeof value === "string" && value.trim().length >= 3)
    .map((value) => value.trim()))]
    .sort((a, b) => b.length - a.length); // longest first: a full name wins over a shorter overlap
  const studentPattern = identities.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${identities.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu")
    : null;
  let redactions = 0;
  const replace = (pattern, label) => (value) => value.replace(pattern, () => { redactions += 1; return label; });
  // Emails, IDs and phones first: a name inside an email address must not
  // leave the rest of the address behind.
  const steps = [
    replace(EMAIL, "[email]"),
    replace(NATIONAL_ID, "[id-number]"),
    replace(PHONE, "[phone]"),
    ...(studentPattern ? [replace(studentPattern, "[student]")] : []),
  ];
  const scrubText = (value) => (typeof value === "string" ? steps.reduce((text, step) => step(text), value) : value);
  return { scrubText, get redactions() { return redactions; } };
}

// Identifier and structural fields: codes, IDs, dates and vocabulary values the
// calculation and evidence checks rely on. Every other string in the course
// file, including fields this module does not know about, is scrubbed.
const STRUCTURAL_KEYS = new Set(["code", "clo", "plo", "ploCode", "plos", "question", "assessment", "assessmentType", "band", "evidenceId",
  "rubric", "taxonomyLevel", "domain", "status", "mappingMethod", "collectedOn", "surveyId", "studentId", "knowledgeProfile", "wp", "ea", "id"]);

// Apply the scrubber to every free-text string of the course file.
export function scrubCourseFileText(doc, roster) {
  const scrubber = createScrubber(roster);
  const walk = (value, key) => {
    if (typeof value === "string") return STRUCTURAL_KEYS.has(key) ? value : scrubber.scrubText(value);
    if (Array.isArray(value)) return value.map((item) => walk(item, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    return value;
  };
  return { document: walk(doc, null), redactions: scrubber.redactions };
}
