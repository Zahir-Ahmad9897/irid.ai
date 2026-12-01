import React, { useState } from "react";
import { academicApi as api } from "../../academic-api.js";
import { studentsNeedingFollowUp } from "../../lib/obeChecklist.js";

const inputClass = "input-flat min-h-[44px] w-full rounded-lg px-sm";
const STATE_LABEL = { planned: "Planned", in_progress: "In progress", attained: "Attained after follow-up", not_attained: "Not attained after follow-up" };

// FR-OBE-REMEDIATION-001: plan and close follow-up for students who missed an outcome.
export default function StudentFollowUp({ id, attainment, roster, remediations, run, onSaved }) {
  const [planFor, setPlanFor] = useState(null);
  const [plan, setPlan] = useState({ plan: "", dueOn: "" });
  const [closing, setClosing] = useState(null);
  const [result, setResult] = useState({ reassessedPercentage: "", outcomeNote: "" });
  const rows = studentsNeedingFollowUp(attainment, roster, remediations);
  const label = (row) => `${row.registrationNumber || row.studentId} ${row.name}`.trim();
  const savePlan = (event) => {
    event.preventDefault();
    run(async () => {
      await api.planRemediation(id, { studentId: planFor.studentId, outcomeCode: planFor.outcomeCode, plan: plan.plan, ...(plan.dueOn ? { dueOn: plan.dueOn } : {}) });
      setPlanFor(null); setPlan({ plan: "", dueOn: "" }); await onSaved();
    });
  };
  const move = (item, body) => run(async () => { await api.transitionRemediation(id, item.id, body); setClosing(null); await onSaved(); });
  return (
    <details className="rounded-lg border border-border-subtle bg-surface-base p-md">
      <summary className="min-h-[44px] cursor-pointer py-sm font-semibold">
        Students needing follow-up · {rows.filter((row) => !row.hasOpenPlan).length} without a plan
      </summary>
      <p className="text-body-sm text-on-surface-muted">Students who were assessed on an outcome and did not reach the student target, from the saved revision.</p>
      {!rows.length && <p role="status" className="mt-sm text-body-sm">No student is below the target on any outcome.</p>}
      {rows.length > 0 && (
        <div className="mt-sm overflow-x-auto">
          <table className="w-full text-left text-body-sm">
            <thead><tr><th scope="col">Student</th><th scope="col">Outcome</th><th scope="col">Result</th><th scope="col">Action</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.studentId}:${row.outcomeCode}`}>
                  <th scope="row">{label(row)}</th>
                  <td>{row.outcomeCode}</td>
                  <td>{row.percentage.toFixed(1)}%</td>
                  <td>{row.hasOpenPlan ? "Plan open" : <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => setPlanFor(row)}>Plan follow-up</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {planFor && (
        <form className="mt-md space-y-sm rounded-lg border border-border-subtle p-sm" onSubmit={savePlan}>
          <p className="font-semibold">Follow-up for {label(planFor)} on {planFor.outcomeCode}</p>
          <label className="block text-body-sm"><span className="font-semibold">Plan</span><textarea className={`${inputClass} py-sm`} rows={3} required minLength={5} value={plan.plan} placeholder="e.g. Two tutorial sessions and a re-test" onChange={(e) => setPlan({ ...plan, plan: e.target.value })} /></label>
          <label className="block text-body-sm"><span className="font-semibold">Due date (optional)</span><input className={inputClass} type="date" value={plan.dueOn} onChange={(e) => setPlan({ ...plan, dueOn: e.target.value })} /></label>
          <div className="flex gap-sm"><button className="btn-primary min-h-[44px] rounded-md px-md">Save plan</button><button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => setPlanFor(null)}>Cancel</button></div>
        </form>
      )}
      {remediations.length > 0 && (
        <div className="mt-md overflow-x-auto">
          <h4 className="font-semibold">Follow-up plans</h4>
          <table className="w-full text-left text-body-sm">
            <thead><tr><th scope="col">Student</th><th scope="col">Outcome</th><th scope="col">Before</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
            <tbody>
              {remediations.map((item) => (
                <tr key={item.id}>
                  <th scope="row">{item.registration_number} {item.student_name}</th>
                  <td>{item.outcome_code}</td>
                  <td>{Number(item.baseline_percentage).toFixed(1)}%</td>
                  <td>{STATE_LABEL[item.state]}{item.reassessed_percentage !== null ? ` · ${Number(item.reassessed_percentage).toFixed(1)}%` : ""}</td>
                  <td>
                    {item.state === "planned" && <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => move(item, { state: "in_progress" })}>Start</button>}
                    {item.state === "in_progress" && <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => { setClosing(item); setResult({ reassessedPercentage: "", outcomeNote: "" }); }}>Record result</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {closing && (
        <form className="mt-md space-y-sm rounded-lg border border-border-subtle p-sm" onSubmit={(event) => {
          event.preventDefault();
          const value = Number(result.reassessedPercentage);
          move(closing, { state: value >= Number(attainment?.studentTarget ?? 0) ? "attained" : "not_attained", reassessedPercentage: value, outcomeNote: result.outcomeNote });
        }}>
          <p className="font-semibold">Re-assessment for {closing.registration_number} on {closing.outcome_code}</p>
          <label className="block text-body-sm"><span className="font-semibold">Re-assessed result (%)</span><input className={inputClass} type="number" min="0" max="100" step="0.01" required value={result.reassessedPercentage} onChange={(e) => setResult({ ...result, reassessedPercentage: e.target.value })} /></label>
          <label className="block text-body-sm"><span className="font-semibold">What was re-assessed</span><input className={inputClass} required minLength={5} value={result.outcomeNote} placeholder="e.g. Re-test on 12 Jan, Q1–Q3" onChange={(e) => setResult({ ...result, outcomeNote: e.target.value })} /></label>
          <p className="text-body-sm text-on-surface-muted">Marked attained when the result reaches the student target ({attainment?.studentTarget ?? "—"}%).</p>
          <div className="flex gap-sm"><button className="btn-primary min-h-[44px] rounded-md px-md">Save result</button><button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => setClosing(null)}>Cancel</button></div>
        </form>
      )}
    </details>
  );
}
