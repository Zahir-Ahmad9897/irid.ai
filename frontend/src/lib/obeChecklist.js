// "What's missing" for one course file (docs/obe/03-course-file.md). Built only
// from what the server returned for the saved revision plus the unsaved flag;
// the server remains the authority on approval.

/**
 * @returns {{ items: {id:string,label:string,done:boolean,required:boolean,hint:string}[], remaining: number }}
 */
export function courseFileChecklist({ data, governance, dirty, latestSurvey = null }) {
  const file = data?.file || null;
  const scrutiny = data?.scrutiny || null;
  const attainment = data?.attainment || null;
  const policy = data?.obePolicy || null;
  const approved = file?.state === "approved";
  const items = [];
  const add = (id, label, done, required, hint) => items.push({ id, label, done: Boolean(done), required, hint });

  add("specification", "Course specification assigned", governance?.courseSpecification, false,
    "Ask your department administrator to assign the approved specification before you save.");
  add("saved", "Course file saved", file && !dirty, true,
    dirty ? "You have unsaved changes. Click Save and calculate." : "Click Save and calculate.");
  add("assessed", "Every CLO has at least one question", scrutiny && !scrutiny.unassessedClos.length, true,
    scrutiny?.unassessedClos?.length ? `Add questions for ${scrutiny.unassessedClos.join(", ")}.` : "Save to check.");
  add("mapped", "Every CLO is mapped to a PLO", scrutiny && !scrutiny.unmappedClos.length, true,
    scrutiny?.unmappedClos?.length ? `Map ${scrutiny.unmappedClos.join(", ")} to a PLO.` : "Save to check.");
  add("marks", "Marks complete for all students", attainment?.complete, true,
    "Fill every cell in Question marks (a mark, or ab/ex/wd), then save.");
  if (policy?.indirectWeight > 0) {
    const missing = (file?.document?.clos || []).filter((clo) => !(file.document.indirectResults || []).some((item) => item.clo === clo.code)).map((clo) => clo.code);
    add("indirect", "Indirect (survey) result for every CLO", file && !missing.length, true,
      latestSurvey ? (missing.length ? `Save again to apply the survey, or enter results for ${missing.join(", ")}.` : "") : "Record the course exit survey below, then save.");
  }
  const artifactsMissing = scrutiny ? scrutiny.missingSampleScripts.length + scrutiny.missingSolutions.length : null;
  add("artifacts", "Sample scripts (best/average/worst) and solutions linked", scrutiny && artifactsMissing === 0, policy?.requireCourseFileArtifacts === true,
    scrutiny ? [...scrutiny.missingSampleScripts.map((item) => `${item.assessment}: ${item.bands.join("/")}`), ...scrutiny.missingSolutions.map((item) => `${item}: solution`)].join("; ") : "Save to check.");
  add("approved", "Approved by an independent reviewer", approved, true,
    "When everything above is done, ask an administrator who did not prepare this file to approve it.");

  const remaining = items.filter((item) => item.required && !item.done).length;
  return { items, remaining };
}

// Students who were assessed on an outcome and did not attain it, with names
// from the roster. Existing open remediation plans are marked.
export function studentsNeedingFollowUp(attainment, roster, remediations = []) {
  if (!attainment) return [];
  const names = new Map((roster || []).map((student) => [student.id, student]));
  const open = new Set(remediations.filter((item) => ["planned", "in_progress"].includes(item.state)).map((item) => `${item.student_id}:${item.outcome_code}`));
  const rows = [];
  for (const outcome of [...(attainment.clos || []), ...(attainment.plos || [])]) {
    for (const result of outcome.students || []) {
      if (result.status !== "assessed" || result.attained !== false) continue;
      const student = names.get(result.studentId);
      rows.push({
        studentId: result.studentId,
        name: student?.name || "",
        registrationNumber: student?.registration_number || student?.registrationNumber || "",
        outcomeCode: outcome.code,
        percentage: result.percentage,
        hasOpenPlan: open.has(`${result.studentId}:${outcome.code}`),
      });
    }
  }
  return rows.sort((a, b) => a.registrationNumber.localeCompare(b.registrationNumber) || a.outcomeCode.localeCompare(b.outcomeCode));
}

// Course exit survey form -> API body. counts[clo] = [n1..n5] as strings.
export function courseExitSurveyBody(form, cloCodes) {
  const toInt = (value) => (value === "" || value === undefined ? 0 : Number(value));
  const items = cloCodes
    .map((code) => ({ outcomeType: "CLO", outcomeCode: code, counts: [0, 1, 2, 3, 4].map((i) => toInt(form.counts?.[code]?.[i])) }))
    .filter((item) => item.counts.some((n) => n > 0));
  return {
    periodLabel: String(form.periodLabel || "").trim(),
    collectedOn: form.collectedOn,
    respondents: toInt(form.respondents),
    ...(form.invited === "" || form.invited === undefined ? {} : { invited: toInt(form.invited) }),
    ...(form.agreeThreshold ? { agreeThreshold: Number(form.agreeThreshold) } : {}),
    items,
  };
}
