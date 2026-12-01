import { LECTURE_MAXIMUMS, LAB_MAXIMUMS } from "./gradebook-policy.js";
export function validatePolicy(input) {
  if (
    !input ||
    !Number.isFinite(input.minimumAttendance) ||
    input.minimumAttendance < 0 ||
    input.minimumAttendance > 100
  )
    throw new Error("Minimum attendance must be 0–100.");
  if (!["session", "hours"].includes(input.basis))
    throw new Error("Choose session or hours basis.");
  if (
    !Number.isFinite(input.lateCredit) ||
    input.lateCredit < 0 ||
    input.lateCredit > 1
  )
    throw new Error("Late credit must be 0–1.");
  if (!["exclude", "present", "absent"].includes(input.excused))
    throw new Error("Choose how excused absences count.");
  if (
    !Number.isInteger(input.editHours) ||
    input.editHours < 0 ||
    input.editHours > 720
  )
    throw new Error("Editing window must be 0–720 hours.");
  for (const type of ["lecture", "lab"]) {
    const entries = Object.entries(input[type] || {});
    if (
      !entries.length ||
      entries.length > 100 ||
      entries.some(
        ([code, max]) =>
          !/^\w{1,40}$/.test(code) ||
          !Number.isFinite(max) ||
          max <= 0 ||
          max > 10000,
      )
    )
      throw new Error(
        "Assessment components require unique codes and positive maxima.",
      );
  }
  const obe = input.obe === undefined ? {
    studentTarget: 50,
    cohortTarget: 60,
    directWeight: 1,
    indirectWeight: 0,
    mappingMethod: "strength_weighted",
    requireModeration: true,
    requireCourseFileArtifacts: false,
  } : validateObePolicy(input.obe);
  return {
    minimumAttendance: input.minimumAttendance,
    basis: input.basis,
    lateCredit: input.lateCredit,
    excused: input.excused,
    editHours: input.editHours,
    lecture: input.lecture,
    lab: input.lab,
    obe,
  };
}

export function validateObePolicy(input) {
  for (const key of ["studentTarget", "cohortTarget"])
    if (!Number.isFinite(input?.[key]) || input[key] < 0 || input[key] > 100)
      throw new Error("OBE attainment targets must be 0–100.");
  for (const key of ["directWeight", "indirectWeight"])
    if (!Number.isFinite(input?.[key]) || input[key] < 0 || input[key] > 1)
      throw new Error("OBE assessment weights must be 0–1.");
  if (Math.abs(input.directWeight + input.indirectWeight - 1) > 0.000001)
    throw new Error("Direct and indirect OBE weights must total 1.");
  if (!["strength_weighted", "equal"].includes(input.mappingMethod))
    throw new Error("Choose a supported PLO aggregation method.");
  return {
    studentTarget: input.studentTarget,
    cohortTarget: input.cohortTarget,
    directWeight: input.directWeight,
    indirectWeight: input.indirectWeight,
    mappingMethod: input.mappingMethod,
    requireModeration: input.requireModeration !== false,
    // FR-OBE-FILE-001: approval needs best/average/worst scripts and a solution per assessment.
    requireCourseFileArtifacts: input.requireCourseFileArtifacts === true,
  };
}
export const legacyMaximums = (type) =>
  type === "lab" ? LAB_MAXIMUMS : LECTURE_MAXIMUMS;
// Session states that never count toward attendance: cancelled classes and the
// audit-visible terminal dispositions from migration 121 (rejected/deleted).
// They are excluded from both the denominator and the pending count, so a
// rejected or deleted session can never hold eligibility at "pending" forever.
export const EXCLUDED_SESSION_STATES = Object.freeze([
  "cancelled",
  "rejected",
  "deleted",
]);
export function attendanceSummary(records, rules) {
  validatePolicy(rules);
  let earned = 0,
    possible = 0,
    pending = 0,
    totalClasses = 0,
    totalPresent = 0,
    totalAbsent = 0,
    presentByCamera = 0,
    presentByManual = 0;
  for (const row of records) {
    if (EXCLUDED_SESSION_STATES.includes(row.state)) continue;
    if (row.state !== "finalized" || row.status === "unresolved") {
      pending++;
      continue;
    }
    totalClasses++;
    if (row.status === "present") totalPresent++;
    if (row.status === "absent") totalAbsent++;
    // Evidence provenance for attended (present/late) finalized records:
    // camera = a live face match was recorded; anything else was hand-entered.
    if (row.status === "present" || row.status === "late") {
      if (row.evidence_status === "live_match") presentByCamera++;
      else presentByManual++;
    }
    if (row.status === "excused" && rules.excused === "exclude") continue;
    const weight = rules.basis === "hours" ? Number(row.hours) : 1;
    if (!Number.isFinite(weight) || weight <= 0)
      throw new Error("Invalid session duration.");
    possible += weight;
    earned +=
      weight *
      (row.status === "present" ||
      (row.status === "excused" && rules.excused === "present")
        ? 1
        : row.status === "late"
          ? rules.lateCredit
          : 0);
  }
  const percentage = possible ? (earned / possible) * 100 : null;
  return {
    earned,
    possible,
    pending,
    totalClasses,
    totalPresent,
    totalAbsent,
    presentByCamera,
    presentByManual,
    percentage,
    eligible:
      percentage === null || pending > 0
        ? null
        : percentage >= rules.minimumAttendance,
  };
}
// Offering-level provenance: what share of attended records were hand-entered
// rather than backed by a live camera match. null when nothing was attended.
export function attendanceEvidenceTotals(summaries) {
  let presentByCamera = 0,
    presentByManual = 0;
  for (const s of summaries) {
    presentByCamera += s.presentByCamera || 0;
    presentByManual += s.presentByManual || 0;
  }
  const attended = presentByCamera + presentByManual;
  return {
    presentByCamera,
    presentByManual,
    manualSharePercentage: attended ? (presentByManual / attended) * 100 : null,
  };
}
export function csv(rows) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          let s = String(value ?? "");
          if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
          return '"' + s.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
}
