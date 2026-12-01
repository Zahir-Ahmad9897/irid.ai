import React, { useEffect, useState } from "react";
import { academicApi as api } from "../../academic-api.js";
import { programSurveyBody } from "../../lib/obeMarks.js";
import RowEditor from "./RowEditor.jsx";

const inputClass = "input-flat min-h-[44px] w-full rounded-lg px-sm";
const LEVELS = ["1 Strongly disagree", "2 Disagree", "3 Neutral", "4 Agree", "5 Strongly agree"];
const INSTRUMENTS = [
  { value: "graduating_exit", label: "Graduating student exit survey", types: ["PLO"] },
  { value: "alumni", label: "Alumni survey", types: ["PLO", "PEO"] },
  { value: "employer", label: "Employer survey", types: ["PLO", "PEO"] },
];
const COMMITTEES = [
  ["industrial_advisory_board", "Industrial advisory board"], ["board_of_studies", "Board of studies"],
  ["departmental_obe_committee", "Departmental OBE committee"], ["qec_review", "QEC review"],
  ["board_of_faculty", "Board of faculty"], ["academic_council", "Academic council"], ["other", "Other"],
];
const committeeLabel = Object.fromEntries(COMMITTEES);
const blankDecision = () => ({ decision: "", outcomeCodes: [], cqiActionId: "" });
const blankSurvey = () => ({ instrument: "graduating_exit", periodLabel: "", collectedOn: "", respondents: "", invited: "", counts: {} });
const blankMeeting = () => ({ committee: "industrial_advisory_board", heldOn: "", membersPresent: "", externalMembersPresent: "0", agenda: "", minutesEvidenceId: "", decisions: [blankDecision()] });

// FR-OBE-SURVEY-001 / FR-OBE-COMMITTEE-001: program-level indirect evidence and committee records.
export default function ProgramQualityRecords({ data, execute }) {
  const [programId, setProgramId] = useState("");
  const [records, setRecords] = useState(null);
  const [survey, setSurvey] = useState(blankSurvey);
  const [meeting, setMeeting] = useState(blankMeeting);
  const version = data.programVersions.filter((item) => item.state === "published" && item.program_id === programId).sort((a, b) => b.version - a.version)[0];
  const load = async (id = programId) => {
    if (!id) { setRecords(null); return; }
    const [surveys, meetings] = await Promise.all([api.programSurveys(id), api.committeeMeetings(id)]);
    setRecords({ surveys: surveys.surveys, meetings: meetings.meetings, cqiActions: meetings.cqiActions, minutes: meetings.minutes });
  };
  useEffect(() => { execute(() => load(programId)); }, [programId]);
  const instrument = INSTRUMENTS.find((item) => item.value === survey.instrument);
  const outcomes = version ? instrument.types.flatMap((type) => ((type === "PEO" ? version.peos : version.plos) || []).map((item) => ({ type, code: item.code }))) : [];
  const outcomeCodes = version ? [...(version.peos || []), ...(version.plos || [])].map((item) => item.code) : [];
  const setCount = (cell, index, value) => setSurvey((current) => ({ ...current, counts: { ...current.counts, [cell]: Object.assign([...(current.counts[cell] || ["", "", "", "", ""])], { [index]: value }) } }));

  return (
    <div className="space-y-md">
      <label className="block max-w-md text-body-sm"><span className="font-semibold">Program</span>
        <select className={inputClass} value={programId} onChange={(e) => setProgramId(e.target.value)}>
          <option value="">Select program</option>{data.programs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
        </select>
      </label>
      {programId && !version && <p role="status" className="text-body-sm">Publish a program version first; surveys and decisions refer to its PEOs and PLOs.</p>}
      {programId && version && records && <>
        <details className="rounded-lg border border-border-subtle bg-surface-base p-md">
          <summary className="min-h-[44px] cursor-pointer py-sm font-semibold">Program surveys · {records.surveys.length} recorded</summary>
          <p className="text-body-sm text-on-surface-muted">Enter how many respondents chose each answer for each outcome. Only totals are saved. Alumni and employer PEO results appear in PEO attainment.</p>
          {records.surveys.length > 0 && (
            <ul className="mt-sm space-y-xs text-body-sm">
              {records.surveys.map((item) => <li key={item.id}><strong>{INSTRUMENTS.find((x) => x.value === item.instrument)?.label || item.instrument}</strong> · {item.periodLabel} · {item.respondents} responses{item.responseRate !== null ? ` (${item.responseRate.toFixed(0)}% response rate)` : ""}: {item.outcomes.map((o) => `${o.outcomeCode} ${o.percentage === null ? "—" : `${o.percentage.toFixed(0)}%`}`).join(", ")}</li>)}
            </ul>
          )}
          <form className="mt-md space-y-md" onSubmit={(e) => { e.preventDefault(); execute(async () => { await api.recordProgramSurvey(programId, programSurveyBody(survey, outcomes)); setSurvey(blankSurvey()); await load(); }, "Survey recorded."); }}>
            <div className="grid gap-sm sm:grid-cols-2 lg:grid-cols-5">
              <label className="block text-body-sm"><span className="font-semibold">Survey</span><select className={inputClass} value={survey.instrument} onChange={(e) => setSurvey({ ...blankSurvey(), instrument: e.target.value })}>{INSTRUMENTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <label className="block text-body-sm"><span className="font-semibold">Period</span><input className={inputClass} required value={survey.periodLabel} placeholder="e.g. Batch 2022" onChange={(e) => setSurvey({ ...survey, periodLabel: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">Collected on</span><input className={inputClass} type="date" required value={survey.collectedOn} onChange={(e) => setSurvey({ ...survey, collectedOn: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">Respondents</span><input className={inputClass} type="number" min="1" required value={survey.respondents} onChange={(e) => setSurvey({ ...survey, respondents: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">Invited (optional)</span><input className={inputClass} type="number" min="1" value={survey.invited} onChange={(e) => setSurvey({ ...survey, invited: e.target.value })} /></label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-body-sm">
                <caption className="sr-only">Number of respondents choosing each answer, per outcome</caption>
                <thead><tr><th scope="col">Outcome</th>{LEVELS.map((level) => <th key={level} scope="col">{level}</th>)}</tr></thead>
                <tbody>{outcomes.map(({ type, code }) => { const cell = `${type}:${code}`; return (
                  <tr key={cell}><th scope="row">{code}</th>{LEVELS.map((level, i) => <td key={level}><input aria-label={`${code} ${level}`} className={inputClass} type="number" min="0" value={survey.counts[cell]?.[i] ?? ""} onChange={(e) => setCount(cell, i, e.target.value)} /></td>)}</tr>
                ); })}</tbody>
              </table>
            </div>
            <button className="btn-primary min-h-[44px] rounded-md px-md">Save survey</button>
          </form>
        </details>

        <details className="rounded-lg border border-border-subtle bg-surface-base p-md">
          <summary className="min-h-[44px] cursor-pointer py-sm font-semibold">Committee meetings · {records.meetings.length} recorded</summary>
          {records.meetings.length > 0 && (
            <ul className="mt-sm space-y-xs text-body-sm">
              {records.meetings.map((item) => <li key={item.id}><strong>{committeeLabel[item.committee] || item.committee}</strong> · {String(item.held_on).slice(0, 10)} · {item.members_present} present ({item.external_members_present} external) · {item.decisions.length} decision(s)</li>)}
            </ul>
          )}
          <form className="mt-md space-y-md" onSubmit={(e) => { e.preventDefault(); execute(async () => {
            await api.recordCommitteeMeeting(programId, { committee: meeting.committee, heldOn: meeting.heldOn, membersPresent: Number(meeting.membersPresent), externalMembersPresent: Number(meeting.externalMembersPresent || 0), agenda: meeting.agenda,
              ...(meeting.minutesEvidenceId ? { minutesEvidenceId: meeting.minutesEvidenceId } : {}),
              decisions: meeting.decisions.filter((d) => d.decision.trim()).map((d) => ({ decision: d.decision.trim(), outcomeCodes: d.outcomeCodes, ...(d.cqiActionId ? { cqiActionId: d.cqiActionId } : {}) })) });
            setMeeting(blankMeeting()); await load();
          }, "Committee meeting recorded."); }}>
            <div className="grid gap-sm sm:grid-cols-2 lg:grid-cols-4">
              <label className="block text-body-sm"><span className="font-semibold">Committee</span><select className={inputClass} value={meeting.committee} onChange={(e) => setMeeting({ ...meeting, committee: e.target.value })}>{COMMITTEES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="block text-body-sm"><span className="font-semibold">Held on</span><input className={inputClass} type="date" required value={meeting.heldOn} onChange={(e) => setMeeting({ ...meeting, heldOn: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">Members present</span><input className={inputClass} type="number" min="1" required value={meeting.membersPresent} onChange={(e) => setMeeting({ ...meeting, membersPresent: e.target.value })} /></label>
              <label className="block text-body-sm"><span className="font-semibold">External members present</span><input className={inputClass} type="number" min="0" value={meeting.externalMembersPresent} onChange={(e) => setMeeting({ ...meeting, externalMembersPresent: e.target.value })} /></label>
            </div>
            {meeting.committee === "industrial_advisory_board" && <p className="text-body-sm text-on-surface-muted">An industrial advisory board meeting needs at least one external (industry) member present.</p>}
            <label className="block text-body-sm"><span className="font-semibold">Minutes (registered evidence, optional)</span>
              <select className={inputClass} value={meeting.minutesEvidenceId} onChange={(e) => setMeeting({ ...meeting, minutesEvidenceId: e.target.value })}>
                <option value="">Not linked</option>{records.minutes.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.reference}</option>)}
              </select>
              <span className="block text-on-surface-muted">Register minutes as evidence of type “minutes” on any course offering of this department.</span>
            </label>
            <label className="block text-body-sm"><span className="font-semibold">Agenda</span><textarea className={`${inputClass} py-sm`} rows={2} required value={meeting.agenda} onChange={(e) => setMeeting({ ...meeting, agenda: e.target.value })} /></label>
            <RowEditor label="Decisions" rows={meeting.decisions} onChange={(decisions) => setMeeting({ ...meeting, decisions })} newRow={blankDecision} addLabel="Add decision"
              hint="Tick the PEOs or PLOs each decision concerns, and link the CQI action it starts or reviews, if any."
              columns={[
                { key: "decision", label: "Decision", placeholder: "e.g. Add a cloud computing elective" },
                { key: "outcomeCodes", label: "Outcomes", type: "checks", options: outcomeCodes.map((code) => ({ value: code, label: code })) },
                { key: "cqiActionId", label: "CQI action", type: "select", placeholder: "None", options: records.cqiActions.map((item) => ({ value: item.id, label: `${item.course_code} · ${item.outcome_code} · ${item.action.slice(0, 60)}` })) },
              ]} />
            <button className="btn-primary min-h-[44px] rounded-md px-md">Save meeting</button>
          </form>
        </details>
      </>}
    </div>
  );
}
