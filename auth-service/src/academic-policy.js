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
  };
}
export const legacyMaximums = (type) =>
  type === "lab" ? LAB_MAXIMUMS : LECTURE_MAXIMUMS;
export function attendanceSummary(records, rules) {
  validatePolicy(rules);
  let earned = 0,
    possible = 0,
    pending = 0,
    totalClasses = 0,
    totalPresent = 0,
    totalAbsent = 0;
  for (const row of records) {
    if (row.state === "cancelled") continue;
    if (row.state !== "finalized" || row.status === "unresolved") {
      pending++;
      continue;
    }
    totalClasses++;
    if (row.status === "present") totalPresent++;
    if (row.status === "absent") totalAbsent++;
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
    percentage,
    eligible:
      percentage === null || pending > 0
        ? null
        : percentage >= rules.minimumAttendance,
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
