import React, { useState } from "react";
import { academicApi as api } from "../../academic-api.js";
import { courseExitSurveyBody } from "../../lib/obeChecklist.js";

const inputClass = "input-flat min-h-[44px] w-full rounded-lg px-sm";
const LEVELS = ["1 Strongly disagree", "2 Disagree", "3 Neutral", "4 Agree", "5 Strongly agree"];

// FR-OBE-SURVEY-001: enter response counts per CLO; only totals are stored.
export default function CourseExitSurvey({ id, cloCodes, surveys, run, onSaved }) {
  const [form, setForm] = useState({ periodLabel: "", collectedOn: "", respondents: "", invited: "", counts: {} });
  const setCount = (code, index, value) => setForm((current) => ({
    ...current,
    counts: { ...current.counts, [code]: Object.assign([...(current.counts[code] || ["", "", "", "", ""])], { [index]: value }) },
  }));
  const submit = (event) => {
    event.preventDefault();
    run(async () => {
      await api.recordCourseSurvey(id, courseExitSurveyBody(form, cloCodes));
      setForm({ periodLabel: "", collectedOn: "", respondents: "", invited: "", counts: {} });
      await onSaved();
    });
  };
  const latest = surveys[0];
  return (
    <details className="rounded-lg border border-border-subtle bg-surface-base p-md">
      <summary className="min-h-[44px] cursor-pointer py-sm font-semibold">
        Course exit survey {latest ? `· latest ${latest.periodLabel} (${latest.respondents} responses)` : "· not recorded"}
      </summary>
      <p className="text-body-sm text-on-surface-muted">
        Enter how many students chose each answer for each CLO. Only these totals are saved, never who answered.
        The latest survey becomes the indirect CLO result the next time you save the course file.
      </p>
      {latest && (
        <ul className="mt-sm text-body-sm">
          {latest.outcomes.map((item) => (
            <li key={item.outcomeCode}>{item.outcomeCode}: {item.percentage === null ? "no responses" : `${item.percentage.toFixed(1)}% agree or strongly agree`} ({item.responses} responses)</li>
          ))}
        </ul>
      )}
      <form className="mt-md space-y-md" onSubmit={submit}>
        <div className="grid gap-sm sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-body-sm"><span className="font-semibold">Period</span><input className={inputClass} required value={form.periodLabel} placeholder="e.g. Fall 2026" onChange={(e) => setForm({ ...form, periodLabel: e.target.value })} /></label>
          <label className="block text-body-sm"><span className="font-semibold">Collected on</span><input className={inputClass} type="date" required value={form.collectedOn} onChange={(e) => setForm({ ...form, collectedOn: e.target.value })} /></label>
          <label className="block text-body-sm"><span className="font-semibold">Students who answered</span><input className={inputClass} type="number" min="1" required value={form.respondents} onChange={(e) => setForm({ ...form, respondents: e.target.value })} /></label>
          <label className="block text-body-sm"><span className="font-semibold">Students invited (optional)</span><input className={inputClass} type="number" min="1" value={form.invited} onChange={(e) => setForm({ ...form, invited: e.target.value })} /></label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm">
            <caption className="sr-only">Number of students choosing each answer, per CLO</caption>
            <thead><tr><th scope="col">CLO</th>{LEVELS.map((level) => <th key={level} scope="col">{level}</th>)}</tr></thead>
            <tbody>
              {cloCodes.map((code) => (
                <tr key={code}>
                  <th scope="row">{code}</th>
                  {LEVELS.map((level, index) => (
                    <td key={level}>
                      <input aria-label={`${code} ${level}`} className={inputClass} type="number" min="0" value={form.counts[code]?.[index] ?? ""} onChange={(e) => setCount(code, index, e.target.value)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="btn-primary min-h-[44px] rounded-md px-md">Save survey</button>
      </form>
    </details>
  );
}
