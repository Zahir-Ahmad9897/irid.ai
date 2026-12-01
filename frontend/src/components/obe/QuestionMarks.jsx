import React, { useState } from "react";
import { markText, parseMarkInput, parseMarksCsv, setMark } from "../../lib/obeMarks.js";

const inputClass = "input-flat min-h-[44px] w-full min-w-[4.5rem] rounded-lg px-sm";

// OBE question marks for the course file. Blank cells stay incomplete (never zero).
export default function QuestionMarks({ doc, students, change, locked, run }) {
  const [drafts, setDrafts] = useState({}); // cell key -> text being typed
  const [errors, setErrors] = useState({});
  const [scoring, setScoring] = useState(null); // { student, question }
  const questions = doc.questions.filter((question) => question.code);
  const rubrics = new Map((doc.rubrics || []).map((rubric) => [rubric.code, rubric]));
  const markOf = (studentId, code) => doc.marks.find((mark) => mark.studentId === studentId && mark.question === code);
  const key = (studentId, code) => `${studentId}:${code}`;

  const commit = (student, question, value) => {
    const cell = key(student.id, question.code);
    const parsed = parseMarkInput(value, question);
    setErrors((current) => ({ ...current, [cell]: parsed.error || "" }));
    if (parsed.error) return;
    setDrafts((current) => { const next = { ...current }; delete next[cell]; return next; });
    change("marks", setMark(doc.marks, student.id, question.code, parsed.mark));
  };
  const importCsv = (file) => run(async () => {
    if (file.size > 1_000_000) throw new Error("The CSV must be under 1 MB.");
    const imported = parseMarksCsv(await file.text(), students, questions);
    let marks = doc.marks;
    for (const mark of imported) { const { studentId, question, ...rest } = mark; marks = setMark(marks, studentId, question, rest); }
    change("marks", marks);
  });
  const messages = Object.values(errors).filter(Boolean);

  return (
    <section className="space-y-sm" aria-labelledby="question-marks">
      <h3 id="question-marks" className="text-headline-sm">Question marks</h3>
      <p id="mark-codes" className="text-body-sm text-on-surface-muted">
        Type a mark, or a code: <strong>ab</strong> absent (counts 0), <strong>ex</strong> excused (left out),
        <strong> wd</strong> withdrawn (student leaves the course results), <strong>in</strong> incomplete.
        Blank cells stay incomplete; they are never treated as zero. Save to recalculate.
      </p>
      {!students.length && <p role="status">Enroll students in this offering before entering marks.</p>}
      {students.length > 0 && questions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm">
            <thead>
              <tr>
                <th scope="col">Student</th>
                {questions.map((question) => <th key={question.code} scope="col">{question.code} / {question.maximum}{question.rubric ? " (rubric)" : ""}</th>)}
              </tr>
            </thead>
            <tbody>
              {students.map((student) => (
                <tr key={student.id}>
                  <th scope="row" className="pr-md">{student.registration_number} · {student.name}</th>
                  {questions.map((question) => {
                    const cell = key(student.id, question.code);
                    const mark = markOf(student.id, question.code);
                    return (
                      <td key={question.code}>
                        <input className={inputClass} disabled={locked} aria-label={`${student.name}: ${question.code}`} aria-describedby="mark-codes"
                          aria-invalid={errors[cell] ? true : undefined}
                          value={drafts[cell] ?? markText(mark)}
                          onChange={(e) => setDrafts((current) => ({ ...current, [cell]: e.target.value }))}
                          onBlur={(e) => { if (drafts[cell] !== undefined) commit(student, question, e.target.value); }} />
                        {question.rubric && (
                          <button type="button" disabled={locked || !rubrics.has(question.rubric)} className="btn-secondary mt-xs min-h-[44px] w-full rounded-md px-sm"
                            onClick={() => setScoring({ student, question })}>Score</button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {messages.length > 0 && <ul role="alert" className="text-body-sm text-status-error">{messages.map((message, i) => <li key={i}>{message}</li>)}</ul>}
      {scoring && (
        <RubricScoring rubric={rubrics.get(scoring.question.rubric)} student={scoring.student} question={scoring.question}
          mark={markOf(scoring.student.id, scoring.question.code)}
          onCancel={() => setScoring(null)}
          onSave={(criteria) => { change("marks", setMark(doc.marks, scoring.student.id, scoring.question.code, { criteria })); setScoring(null); }} />
      )}
      <label className="block text-body-sm">
        <span className="font-semibold">Import marks CSV</span>
        <span className="block text-on-surface-muted">Header <code>registration,question,score</code>; score can be a mark or a code. Imported cells replace existing ones.</span>
        <input type="file" accept=".csv,text/csv" disabled={locked} className="mt-xs block min-h-[44px]"
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) importCsv(file); }} />
      </label>
    </section>
  );
}

function RubricScoring({ rubric, student, question, mark, onSave, onCancel }) {
  const [criteria, setCriteria] = useState(() => ({ ...(mark?.criteria || {}) }));
  const complete = rubric.criteria.every((criterion) => criteria[criterion.code] !== undefined);
  return (
    <form className="space-y-sm rounded-lg border border-border-subtle p-md" onSubmit={(e) => { e.preventDefault(); if (complete) onSave(criteria); }}>
      <p className="font-semibold">{question.code} for {student.registration_number} · {student.name} — {rubric.title || rubric.code}</p>
      {rubric.criteria.map((criterion) => (
        <label key={criterion.code} className="block text-body-sm">
          <span className="font-semibold">{criterion.code}: {criterion.description}</span>
          <select className={inputClass} required value={criteria[criterion.code] ?? ""}
            onChange={(e) => setCriteria((current) => ({ ...current, [criterion.code]: Number(e.target.value) }))}>
            <option value="" disabled>Choose a level</option>
            {criterion.levels.map((level) => <option key={level.score} value={level.score}>{level.score} — {level.descriptor}</option>)}
          </select>
        </label>
      ))}
      <p className="text-body-sm">Total: {Object.values(criteria).reduce((sum, score) => sum + Number(score), 0)} / {question.maximum}</p>
      <div className="flex gap-sm"><button className="btn-primary min-h-[44px] rounded-md px-md" disabled={!complete}>Use these levels</button><button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}
