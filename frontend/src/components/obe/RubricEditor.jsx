import React from "react";
import { rubricMaximum } from "../../lib/obeMarks.js";

const inputClass = "input-flat min-h-[44px] w-full rounded-lg px-sm";
const blankCriterion = (n) => ({ code: `C${n}`, description: "", levels: [{ score: 0, descriptor: "" }, { score: 1, descriptor: "" }] });

// FR-OBE-RUBRIC-001: analytic rubrics stored in the course file.
export default function RubricEditor({ rubrics = [], onChange, locked }) {
  const update = (index, next) => onChange(rubrics.map((rubric, n) => (n === index ? next : rubric)));
  const setCriterion = (r, c, next) => update(r, { ...rubrics[r], criteria: rubrics[r].criteria.map((item, n) => (n === c ? next : item)) });
  return (
    <details className="rounded-lg border border-border-subtle bg-surface-base p-md">
      <summary className="min-h-[44px] cursor-pointer py-sm font-semibold">Rubrics · {rubrics.length ? rubrics.map((r) => r.code).join(", ") : "none"}</summary>
      <p className="text-body-sm text-on-surface-muted">
        Use a rubric for practical, lab or presentation work. Questions on psychomotor or affective CLOs must use one.
        Each criterion has levels with scores; the rubric's maximum is the sum of the top levels.
      </p>
      <fieldset disabled={locked} className="space-y-md">
        {rubrics.map((rubric, r) => (
          <div key={r} className="space-y-sm rounded-lg border border-border-subtle p-sm">
            <div className="grid gap-sm sm:grid-cols-[10rem_1fr_auto] sm:items-end">
              <label className="block text-body-sm"><span className="font-semibold">Rubric code</span><input className={inputClass} value={rubric.code} placeholder="LAB" onChange={(e) => update(r, { ...rubric, code: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">Title</span><input className={inputClass} value={rubric.title || ""} placeholder="Lab performance" onChange={(e) => update(r, { ...rubric, title: e.target.value })} /></label>
              <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => onChange(rubrics.filter((_, n) => n !== r))}>Remove rubric</button>
            </div>
            <p className="text-body-sm">Maximum: <strong>{rubricMaximum(rubric)}</strong></p>
            {rubric.criteria.map((criterion, c) => (
              <fieldset key={c} className="space-y-xs rounded-md border border-border-subtle p-sm">
                <legend className="px-xs text-body-sm font-semibold">Criterion {c + 1}</legend>
                <div className="grid gap-sm sm:grid-cols-[8rem_1fr_auto] sm:items-end">
                  <label className="block text-body-sm"><span className="font-semibold">Code</span><input className={inputClass} value={criterion.code} onChange={(e) => setCriterion(r, c, { ...criterion, code: e.target.value })} /></label>
                  <label className="block text-body-sm"><span className="font-semibold">What is judged</span><input className={inputClass} value={criterion.description} placeholder="Follows safety procedure" onChange={(e) => setCriterion(r, c, { ...criterion, description: e.target.value })} /></label>
                  <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => update(r, { ...rubric, criteria: rubric.criteria.filter((_, n) => n !== c) })}>Remove criterion</button>
                </div>
                {criterion.levels.map((level, l) => (
                  <div key={l} className="grid gap-sm sm:grid-cols-[6rem_1fr_auto] sm:items-end">
                    <label className="block text-body-sm"><span className="font-semibold">Score</span><input className={inputClass} type="number" min="0" step="any" value={level.score} onChange={(e) => setCriterion(r, c, { ...criterion, levels: criterion.levels.map((item, n) => (n === l ? { ...item, score: e.target.value === "" ? "" : Number(e.target.value) } : item)) })} /></label>
                    <label className="block text-body-sm"><span className="font-semibold">Descriptor</span><input className={inputClass} value={level.descriptor} placeholder="Works independently" onChange={(e) => setCriterion(r, c, { ...criterion, levels: criterion.levels.map((item, n) => (n === l ? { ...item, descriptor: e.target.value } : item)) })} /></label>
                    <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" disabled={criterion.levels.length <= 2} onClick={() => setCriterion(r, c, { ...criterion, levels: criterion.levels.filter((_, n) => n !== l) })}>Remove level</button>
                  </div>
                ))}
                <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" disabled={criterion.levels.length >= 10}
                  onClick={() => setCriterion(r, c, { ...criterion, levels: [...criterion.levels, { score: Math.max(0, ...criterion.levels.map((x) => Number(x.score) || 0)) + 1, descriptor: "" }] })}>Add level</button>
              </fieldset>
            ))}
            <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => update(r, { ...rubric, criteria: [...rubric.criteria, blankCriterion(rubric.criteria.length + 1)] })}>Add criterion</button>
          </div>
        ))}
        <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => onChange([...rubrics, { code: `R${rubrics.length + 1}`, title: "", criteria: [blankCriterion(1)] }])}>Add rubric</button>
      </fieldset>
    </details>
  );
}
