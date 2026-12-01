import React, { useEffect, useState } from "react";
import { academicApi as api } from "../../academic-api.js";
import { assessmentKeys, setArtifact, SAMPLE_SCRIPT_BANDS } from "../../lib/obeCourseFile.js";

// FR-OBE-FILE-001: link best/average/worst sample scripts and a solution per
// assessment to evidence registered for this offering.
export default function CourseFileArtifacts({ id, doc, change, locked, scrutiny }) {
  const [evidence, setEvidence] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.offeringGovernance(id).then((data) => { if (active) setEvidence(data.evidence || []); }).catch(() => { if (active) setError("Registered evidence could not be loaded."); });
    return () => { active = false; };
  }, [id]);
  const assessments = assessmentKeys(doc);
  if (!assessments.length) return null;
  const options = (type) => (evidence || []).filter((item) => item.evidence_type === type);
  const select = (label, type, value, onChange) => <label className="block space-y-xs text-body-sm"><span className="font-semibold">{label}</span>
    <select className="input-flat min-h-[46px] w-full rounded-lg px-md" disabled={locked || !evidence} value={value || ""} onChange={(event) => onChange(event.target.value)}>
      <option value="">Not linked</option>{options(type).map((item) => <option key={item.id} value={item.id}>{item.title} · {item.reference}</option>)}
    </select></label>;
  return <section className="space-y-sm" aria-labelledby="course-file-artifacts">
    <h3 id="course-file-artifacts" className="text-headline-sm">Sample scripts and solutions</h3>
    <p className="text-body-sm text-on-surface-muted">Register scripts and solutions under governed evidence (types “sample script” and “solution”), then link them here. An assessment is a question’s assessment type, or the question code when none is set.</p>
    {error && <p role="alert" className="text-body-sm text-status-error">{error}</p>}
    {assessments.map((assessment) => <fieldset key={assessment} className="grid gap-sm rounded-lg border border-border-subtle p-sm sm:grid-cols-2 lg:grid-cols-4">
      <legend className="px-xs text-body-sm font-semibold">{assessment}</legend>
      {SAMPLE_SCRIPT_BANDS.map((band) => select(`${band[0].toUpperCase()}${band.slice(1)} script`, "sample_script",
        (doc.sampleScripts || []).find((item) => item.assessment === assessment && item.band === band)?.evidenceId,
        (value) => change("sampleScripts", setArtifact(doc.sampleScripts, { assessment, band }, value))))}
      {select("Solution", "solution", (doc.solutions || []).find((item) => item.assessment === assessment)?.evidenceId,
        (value) => change("solutions", setArtifact(doc.solutions, { assessment }, value)))}
    </fieldset>)}
    {scrutiny && (scrutiny.missingSampleScripts?.length > 0 || scrutiny.missingSolutions?.length > 0) && <p role="status" className="text-body-sm">
      Missing in the saved revision: {[...scrutiny.missingSampleScripts.map((item) => `${item.assessment} (${item.bands.join("/")})`), ...scrutiny.missingSolutions.map((item) => `${item} solution`)].join(", ")}.
    </p>}
  </section>;
}
