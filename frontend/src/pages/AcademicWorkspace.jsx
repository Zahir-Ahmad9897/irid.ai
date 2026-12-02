import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { StateStamp } from "../components/ledger.jsx";
import { academicApi as api } from "../academic-api.js";
import StatusBanner from "../components/StatusBanner.jsx";
import ObeGovernance from "../components/obe/ObeGovernance.jsx";
import OfferingEvidence from "../components/obe/OfferingEvidence.jsx";
import CourseFileArtifacts from "../components/obe/CourseFileArtifacts.jsx";
import CourseFileChecklist from "../components/obe/CourseFileChecklist.jsx";
import CourseExitSurvey from "../components/obe/CourseExitSurvey.jsx";
import StudentFollowUp from "../components/obe/StudentFollowUp.jsx";
import QuestionMarks from "../components/obe/QuestionMarks.jsx";
import RubricEditor from "../components/obe/RubricEditor.jsx";
import { rubricMaximum } from "../lib/obeMarks.js";
import { BookOpenCheck, CheckCircle2, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
const inputClass = "input-flat min-h-[46px] w-full rounded-lg px-md";
const buttonClass = "btn-secondary min-h-[44px] px-md rounded-md";
const primaryButtonClass = "btn-primary min-h-[44px] px-md rounded-md";
const OBE_POSITION_KEY = "irid.obe.workspace.scroll-y";
const OBE_OFFERING_KEY = "irid.obe.workspace.offering";

function useObeWorkspacePosition(module) {
  useEffect(() => {
    if (module !== "obe") return undefined;
    let restoring = false;
    let target = 0;
    let deadline = 0;
    try { target = Math.max(0, Number(window.sessionStorage.getItem(OBE_POSITION_KEY) || 0)); } catch { target = 0; }
    restoring = target > 0;
    deadline = Date.now() + 4000;
    const save = () => {
      if (restoring) return;
      try { window.sessionStorage.setItem(OBE_POSITION_KEY, String(Math.round(window.scrollY))); } catch { /* Session storage can be disabled. */ }
    };
    const restore = () => {
      if (!restoring) return;
      window.scrollTo({ top: target, left: 0, behavior: "auto" });
      if (Math.abs(window.scrollY - target) <= 2 || Date.now() >= deadline) restoring = false;
    };
    const frame = window.requestAnimationFrame(restore);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(restore);
    observer?.observe(document.documentElement);
    const visibility = () => { if (document.visibilityState === "hidden") save(); else restore(); };
    window.addEventListener("scroll", save, { passive: true });
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", save);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", visibility);
      restoring = false;
      save();
    };
  }, [module]);
}
const exampleFor = (label) => ({
  "Code": "e.g. CLO1",
  "Description": "e.g. Analyze and compare algorithm performance",
  "Mapped PLO codes (comma separated)": "e.g. PLO2, PLO4",
  "Student attainment target (%) — institution approved": "e.g. 50",
  "Cohort attainment target (%) — institution approved": "e.g. 60",
  "Question code": "e.g. Q1",
  "Question / reference": "e.g. Final exam, Question 1(a)",
  "CLO code": "e.g. CLO2",
  "Maximum marks": "e.g. 10",
  "Week": "e.g. 1",
  "Topic": "e.g. Algorithm analysis and complexity",
  "Instructor feedback and recommendations": "Summarize attainment gaps, observations, and recommendations…",
  "Action": "e.g. Add a guided problem-solving workshop",
  "Owner": "e.g. Course coordinator",
  "Reason for reopening": "Explain why the approved file needs revision…",
  "Policy name": "e.g. Undergraduate Assessment Policy 2026",
  "Approved institutional source / reference": "e.g. Academic Council AC-2026-08",
  "Minimum attendance (%)": "e.g. 75",
  "Editing window (hours)": "e.g. 48",
  "Individual CLO target (%)": "e.g. 50",
  "Cohort attainment target (%)": "e.g. 60",
  "Direct assessment weight (0–1)": "e.g. 0.80",
  "One registration number,name per line (up to 200)": "2026-SE-001, Ayesha Khan\n2026-SE-002, Bilal Ahmed",
}[label]);
function Field({ label, ...props }) {
  return (
    <label className="block text-body-sm space-y-xs">
      <span className="font-semibold text-on-surface">{label}</span>
      <input className={inputClass} placeholder={props.placeholder || exampleFor(label)} {...props} />
    </label>
  );
}
function Area({ label, ...props }) {
  return (
    <label className="block text-body-sm space-y-xs">
      <span className="font-semibold text-on-surface">{label}</span>
      <textarea className={`${inputClass} py-md`} rows={4} placeholder={props.placeholder || exampleFor(label)} {...props} />
    </label>
  );
}
function OutcomeRows({ title, rows, setRows, clo = false, disabled }) {
  return (
    <section className="space-y-sm">
      <h3 className="text-headline-sm">{title}</h3>
      {rows.map((r, i) => (
        <div key={i} className="grid gap-sm md:grid-cols-4">
          <Field
            label="Code"
            value={r.code}
            disabled={disabled}
            onChange={(e) =>
              setRows(
                rows.map((x, n) =>
                  n === i ? { ...x, code: e.target.value } : x,
                ),
              )
            }
          />
          <Field
            label="Description"
            value={r.description}
            disabled={disabled}
            onChange={(e) =>
              setRows(
                rows.map((x, n) =>
                  n === i ? { ...x, description: e.target.value } : x,
                ),
              )
            }
          />
          {clo && (
            <Field
              label="Mapped PLO codes (comma separated)"
              value={r.plos.join(",")}
              disabled={disabled}
              onChange={(e) =>
                setRows(
                  rows.map((x, n) =>
                    n === i
                      ? {
                          ...x,
                          plos: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        }
                      : x,
                  ),
                )
              }
            />
          )}
          <button
            className={buttonClass}
            disabled={disabled}
            onClick={() => setRows(rows.filter((_, n) => n !== i))}
          >
            Remove {r.code || "outcome"}
          </button>
        </div>
      ))}
      <button
        className={buttonClass}
        disabled={disabled}
        onClick={() =>
          setRows([
            ...rows,
            { code: "", description: "", ...(clo ? { plos: [] } : {}) },
          ])
        }
      >
        Add outcome
      </button>
    </section>
  );
}
const blankObe = () => ({
  outline: "",
  feedback: "",
  clos: [],
  plos: [],
  questions: [],
  marks: [],
  weeklyPlan: [],
  cqi: [],
  indirectResults: [],
  studentTarget: "",
  cohortTarget: "",
});
const deepLearningObeDraft = () => ({
  ...blankObe(),
  outline: "HEC Computer Science Curriculum 2025 — Deep Learning. Topics: neural-network foundations; activation and loss functions; forward propagation and backpropagation; optimization and regularization; CNNs; sequence models; transfer learning; responsible model development; implementation with PyTorch or TensorFlow; evaluation, error analysis, and improvement of real-world classification models. This is an HEC-aligned working draft and requires institutional academic approval.",
  plos: [
    { code: "PLO1", description: "Apply computing, mathematical, and domain knowledge to solve computing problems." },
    { code: "PLO2", description: "Identify, formulate, research, and analyze complex computing problems using appropriate principles." },
    { code: "PLO3", description: "Design and evaluate computing solutions that satisfy stated requirements." },
    { code: "PLO5", description: "Select and use appropriate modern computing tools while understanding their limitations." },
  ],
  clos: [
    { code: "CLO1", description: "Explain neural-network fundamentals, activation functions, loss functions, forward propagation, and backpropagation (C2).", plos: ["PLO1"] },
    { code: "CLO2", description: "Design a suitable artificial neural-network architecture for a defined problem (C3).", plos: ["PLO3"] },
    { code: "CLO3", description: "Implement and train a deep-learning model using an appropriate modern framework (C3).", plos: ["PLO5"] },
    { code: "CLO4", description: "Analyze model results using appropriate evaluation metrics and recommend evidence-based improvements (C4).", plos: ["PLO2"] },
  ],
  studentTarget: 50,
  cohortTarget: 60,
  questions: [
    { code: "QZ1", text: "Quiz: neural-network foundations", clo: "CLO1", maximum: 10 },
    { code: "AS1", text: "Assignment: design an ANN architecture", clo: "CLO2", maximum: 10 },
    { code: "MID1", text: "Midterm: backpropagation and optimization", clo: "CLO1", maximum: 10 },
    { code: "MID2", text: "Midterm: architecture selection", clo: "CLO2", maximum: 10 },
    { code: "LAB1", text: "Laboratory: implement and train a model", clo: "CLO3", maximum: 15 },
    { code: "PRJ1", text: "Project: deep-learning implementation", clo: "CLO3", maximum: 12 },
    { code: "PRJ2", text: "Project: evaluation and error analysis", clo: "CLO4", maximum: 8 },
    { code: "FIN1", text: "Final: neural-network concepts", clo: "CLO1", maximum: 5 },
    { code: "FIN2", text: "Final: model design", clo: "CLO2", maximum: 10 },
    { code: "FIN3", text: "Final: result analysis and improvement", clo: "CLO4", maximum: 10 },
  ],
  weeklyPlan: [
    "Deep learning overview and applications", "Perceptrons and multilayer neural networks", "Activation functions and loss functions", "Forward propagation and backpropagation", "Gradient-based optimization", "Regularization, normalization, and dropout", "Convolutional neural networks", "CNN implementation and mid-course review", "Sequence models, RNNs, and LSTMs", "Autoencoders and representation learning", "Transfer learning and fine-tuning", "Data preparation and responsible model development", "Evaluation metrics and error analysis", "Hyperparameter tuning and model improvement", "Applied project development", "Project evaluation and course review",
  ].map((topic, index) => ({ week: index + 1, topic })),
});
function Obe({ id, administrative, run }) {
  const [data, setData] = useState(null),
    [governance, setGovernance] = useState(null),
    [doc, setDoc] = useState(blankObe),
    [dirty, setDirty] = useState(false),
    [weeksExpanded, setWeeksExpanded] = useState(false),
    [reason, setReason] = useState(""),
    [reviewReason, setReviewReason] = useState(""),
    [workflows, setWorkflows] = useState([]),
    [surveys, setSurveys] = useState([]),
    [remediations, setRemediations] = useState([]);
  const loadFollowUp = async () => {
    const [surveyData, remediationData] = await Promise.all([api.courseSurveys(id), api.remediations(id)]);
    setSurveys(surveyData.surveys);
    setRemediations(remediationData.remediations);
  };
  const load = async () => {
    const [d, workflowData, governed] = await Promise.all([
      api.get(id, "obe"),
      api.obeWorkflows(id),
      api.offeringGovernance(id),
      loadFollowUp(),
    ]);
    setData(d);
    setGovernance(governed);
    setWorkflows(workflowData.workflows);
    const specification = governed.courseSpecification;
    const deepLearning = /deep\s*learning/i.test(`${governed.offering?.courseCode || ""} ${governed.offering?.courseTitle || ""}`);
    const nextDocument = d.file?.document || (specification ? {
      ...blankObe(), outline: specification.outline,
      clos: specification.clos.map((item) => ({ ...item, plos: item.mappings.map((mapping) => mapping.ploCode) })),
      plos: governed.plos, weeklyPlan: specification.weeklyPlan || [],
      questions: specification.assessmentBlueprint || [],
      studentTarget: d.obePolicy?.studentTarget ?? "",
      cohortTarget: d.obePolicy?.cohortTarget ?? "",
    } : deepLearning ? deepLearningObeDraft() : blankObe());
    setDoc(nextDocument);
    setDirty(!d.file && !specification && deepLearning);
  };
  useEffect(() => {
    run(load);
  }, [id]);
  if (!data || !governance) return <p role="status">Loading course file…</p>;
  const locked = data.file?.state === "approved";
  const governed = Boolean(governance.courseSpecification);
  const change = (key, value) => {
    setDoc((d) => ({ ...d, [key]: value }));
    setDirty(true);
  };
  const revision = data.file?.revision || 0;
  return (
    <div className="space-y-lg">
      {/* A23: state, revision, approval and targets sit together on the record. */}
      <div role="status" className="flex flex-wrap items-center gap-x-md gap-y-xs border-b-2 border-border-subtle pb-sm text-body-sm">
        <StateStamp state={locked ? "approved" : "draft"} />
        <span>Revision <span className="font-mono">{revision}</span>{dirty ? " · unsaved changes" : ""}</span>
        {locked && data.file?.approved_at && <span>Approved {new Date(data.file.approved_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>}
        {data.obePolicy && <span>Targets: student <span className="font-mono">{data.obePolicy.studentTarget}%</span> · cohort <span className="font-mono">{data.obePolicy.cohortTarget}%</span></span>}
        {!data.file && <span className="text-on-surface-muted">Not saved yet</span>}
      </div>
      <CourseFileChecklist data={data} governance={governance} dirty={dirty} latestSurvey={surveys[0] || null} />
      <p className="text-body-sm text-on-surface-muted">
        CLOs describe this course’s learning outcomes. PLOs describe program
        outcomes. PLO results here are this course’s contribution, not a
        complete program result.
      </p>
      {!data.file && !governed && /deep\s*learning/i.test(`${governance.offering?.courseCode || ""} ${governance.offering?.courseTitle || ""}`) && <StatusBanner type="info" message="A complete HEC-aligned Deep Learning example has been loaded as an unsaved teaching draft. Review the PLO wording and 50%/60% attainment targets with your department or QEC before saving; this example is not institutional approval." />}
      <Area
        label="Course outline / approved source references"
        value={doc.outline}
        disabled={locked || governed}
        onChange={(e) => change("outline", e.target.value)}
      />
      <OutcomeRows
        title="Program learning outcomes (PLOs)"
        rows={doc.plos}
        disabled={locked || governed}
        setRows={(v) => change("plos", v)}
      />
      <OutcomeRows
        title="Course learning outcomes (CLOs)"
        rows={doc.clos}
        disabled={locked || governed}
        clo
        setRows={(v) => change("clos", v)}
      />
      <div className="grid gap-md sm:grid-cols-2">
        <Field
          label="Student attainment target (%) — institution approved"
          type="number"
          min="0"
          max="100"
          required
          disabled={locked || Boolean(data.obePolicy)}
          value={doc.studentTarget}
          onChange={(e) =>
            change(
              "studentTarget",
              e.target.value === "" ? "" : Number(e.target.value),
            )
          }
        />
        <Field
          label="Cohort attainment target (%) — institution approved"
          type="number"
          min="0"
          max="100"
          required
          disabled={locked || Boolean(data.obePolicy)}
          value={doc.cohortTarget}
          onChange={(e) =>
            change(
              "cohortTarget",
              e.target.value === "" ? "" : Number(e.target.value),
            )
          }
        />
      </div>
      <section className="space-y-sm">
        <h3 className="text-headline-sm">Assessment questions</h3>
        {doc.questions.map((q, i) => (
          <div key={i} className="grid gap-sm sm:grid-cols-2 lg:grid-cols-7">
            {[
              ["code", "Question code"],
              ["text", "Question / reference"],
              ["clo", "CLO code"],
              ["maximum", "Maximum marks"],
            ].map(([key, label]) => (
              <Field
                key={key}
                label={label}
                disabled={locked}
                type={key === "maximum" ? "number" : "text"}
                value={q[key]}
                onChange={(e) =>
                  change(
                    "questions",
                    doc.questions.map((x, n) =>
                      n === i
                        ? {
                            ...x,
                            [key]:
                              key === "maximum"
                                ? Number(e.target.value)
                                : e.target.value,
                          }
                        : x,
                    ),
                  )
                }
              />
            ))}
            <Field
              label="Assessment type"
              disabled={locked}
              placeholder="e.g. quiz, mid, final"
              value={q.assessmentType || ""}
              onChange={(e) => change("questions", doc.questions.map((x, n) => (n === i ? { ...x, assessmentType: e.target.value || undefined } : x)))}
            />
            <label className="block text-body-sm space-y-xs">
              <span className="font-semibold text-on-surface">Rubric</span>
              <select className={inputClass} disabled={locked} value={q.rubric || ""}
                onChange={(e) => {
                  const rubric = (doc.rubrics || []).find((item) => item.code === e.target.value);
                  change("questions", doc.questions.map((x, n) => (n === i ? { ...x, rubric: rubric?.code, ...(rubric ? { maximum: rubricMaximum(rubric) } : {}) } : x)));
                }}>
                <option value="">None (plain marks)</option>
                {(doc.rubrics || []).map((item) => <option key={item.code} value={item.code}>{item.code}{item.title ? ` · ${item.title}` : ""}</option>)}
              </select>
            </label>
            <button
              disabled={locked}
              className={buttonClass}
              onClick={() =>
                change(
                  "questions",
                  doc.questions.filter((_, n) => n !== i),
                )
              }
            >
              Remove question
            </button>
          </div>
        ))}
        <button
          className={buttonClass}
          disabled={locked}
          onClick={() =>
            change("questions", [
              ...doc.questions,
              { code: "", text: "", clo: "", maximum: 1 },
            ])
          }
        >
          Add question
        </button>
      </section>
      <RubricEditor rubrics={doc.rubrics || []} locked={locked} onChange={(value) => change("rubrics", value)} />
      <QuestionMarks doc={doc} students={data.students} change={change} locked={locked} run={run} />
      <p className="text-body-sm text-on-surface-muted">
        OBE attainment uses the question marks above. Component grades for the result sheet (quiz, mid, final totals) are kept separately on the{" "}
        <Link to={`/gradebook?offering=${encodeURIComponent(id)}`} className="underline">marks page</Link>.
      </p>
      {data.obePolicy?.indirectWeight > 0 && <section className="space-y-sm"><h3 className="text-headline-sm">Indirect CLO evidence</h3><p className="text-body-sm text-on-surface-muted">Enter the approved survey or rubric percentage for each CLO. The policy combines it with direct assessment using fixed weights.{doc.indirectSource ? ` CLOs covered by the course exit survey (${doc.indirectSource.periodLabel}) use the survey result and are filled in on save.` : ""}</p><div className="grid gap-sm sm:grid-cols-2 lg:grid-cols-3">{doc.clos.map((clo) => <Field key={clo.code} label={`${clo.code} indirect attainment (%)${doc.indirectSource?.closFromSurvey?.includes(clo.code) ? " — course exit survey" : ""}`} type="number" min="0" max="100" disabled={locked || doc.indirectSource?.closFromSurvey?.includes(clo.code)} value={(doc.indirectResults || []).find((item) => item.clo === clo.code)?.percentage ?? ""} onChange={(e) => change("indirectResults", [...(doc.indirectResults || []).filter((item) => item.clo !== clo.code), ...(e.target.value === "" ? [] : [{ clo: clo.code, percentage: Number(e.target.value) }])])} />)}</div></section>}
      <CourseFileArtifacts id={id} doc={doc} change={change} locked={locked} scrutiny={data.scrutiny} />
      <CourseExitSurvey id={id} cloCodes={doc.clos.map((clo) => clo.code).filter(Boolean)} surveys={surveys} run={run} onSaved={loadFollowUp} />
      <StudentFollowUp id={id} attainment={data.attainment} roster={data.students} remediations={remediations} run={run} onSaved={loadFollowUp} />
      <section className="space-y-sm">
        <h3 className="text-headline-sm">Weekly teaching plan</h3>
        {doc.weeklyPlan.slice(0, weeksExpanded ? doc.weeklyPlan.length : 3).map((w, i) => (
          <div key={i} className="grid gap-sm sm:grid-cols-3">
            <Field
              label="Week"
              type="number"
              disabled={locked}
              value={w.week}
              onChange={(e) =>
                change(
                  "weeklyPlan",
                  doc.weeklyPlan.map((x, n) =>
                    n === i ? { ...x, week: Number(e.target.value) } : x,
                  ),
                )
              }
            />
            <Field
              label="Topic"
              disabled={locked}
              value={w.topic}
              onChange={(e) =>
                change(
                  "weeklyPlan",
                  doc.weeklyPlan.map((x, n) =>
                    n === i ? { ...x, topic: e.target.value } : x,
                  ),
                )
              }
            />
            <button
              disabled={locked}
              className={buttonClass}
              onClick={() =>
                change(
                  "weeklyPlan",
                  doc.weeklyPlan.filter((_, n) => n !== i),
                )
              }
            >
              Remove week
            </button>
          </div>
        ))}
        {doc.weeklyPlan.length > 3 && <button type="button" className={buttonClass} aria-expanded={weeksExpanded} onClick={() => setWeeksExpanded((expanded) => !expanded)}>{weeksExpanded ? "Show fewer weeks" : `See more weeks (${doc.weeklyPlan.length - 3})`}</button>}
        <button
          disabled={locked}
          className={buttonClass}
          onClick={() =>
            change("weeklyPlan", [
              ...doc.weeklyPlan,
              { week: doc.weeklyPlan.length + 1, topic: "" },
            ])
          }
        >
          Add week
        </button>
      </section>
      <Area
        label="Instructor feedback and recommendations"
        value={doc.feedback}
        disabled={locked}
        onChange={(e) => change("feedback", e.target.value)}
      />
      <section className="space-y-sm">
        <h3 className="text-headline-sm">
          Continuous quality improvement actions
        </h3>
        {doc.cqi.map((a, i) => (
          <div key={i} className="grid gap-sm sm:grid-cols-3">
            <Field
              label="Action"
              disabled={locked}
              value={a.action}
              onChange={(e) =>
                change(
                  "cqi",
                  doc.cqi.map((x, n) =>
                    n === i ? { ...x, action: e.target.value } : x,
                  ),
                )
              }
            />
            <Field
              label="Owner"
              disabled={locked}
              value={a.owner}
              onChange={(e) =>
                change(
                  "cqi",
                  doc.cqi.map((x, n) =>
                    n === i ? { ...x, owner: e.target.value } : x,
                  ),
                )
              }
            />
            <label>
              Status
              <select
                className={inputClass}
                disabled={locked}
                value={a.status}
                onChange={(e) =>
                  change(
                    "cqi",
                    doc.cqi.map((x, n) =>
                      n === i ? { ...x, status: e.target.value } : x,
                    ),
                  )
                }
              >
                {["open", "in_progress", "closed"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          </div>
        ))}
        <button
          disabled={locked}
          className={buttonClass}
          onClick={() =>
            change("cqi", [
              ...doc.cqi,
              { action: "", owner: "", status: "open" },
            ])
          }
        >
          Add improvement action
        </button>
      </section>
      <div className="flex flex-wrap gap-sm">
        <button
          disabled={locked}
          className="btn-primary min-h-[44px] px-md rounded-md"
          onClick={() =>
            run(async () => {
              await api.save(id, "obe", { document: doc, revision });
              await load();
            })
          }
        >
          Save and calculate
        </button>
        {administrative && !locked && (
          <button
            disabled={dirty || !data.file}
            className="btn-primary min-h-[44px] px-md rounded-md"
            onClick={() =>
              run(async () => {
                await api.transition(id, "approve", { revision });
                await load();
              })
            }
          >
            Approve saved revision
          </button>
        )}
        <button
          className={buttonClass}
          disabled={!data.file || dirty}
          onClick={() => run(() => api.download(id, "obe", "json"))}
        >
          Export course file
        </button>
        <button
          className={buttonClass}
          disabled={!data.file || dirty}
          onClick={() => run(() => api.download(id, "obe", "csv"))}
        >
          Export attainment CSV
        </button>
      </div>
      {locked && administrative && (
        <div className="space-y-sm">
          <Field
            label="Reason for reopening"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            className={buttonClass}
            onClick={() =>
              run(async () => {
                await api.transition(id, "reopen", { revision, reason });
                await load();
              })
            }
          >
            Reopen for correction
          </button>
        </div>
      )}
      {data.attainment && (
        <section className="space-y-sm">
          <h3 className="text-headline-sm">Saved attainment results</h3>
          {dirty && (
            <p>
              These results reflect the saved revision. Save changes to
              recalculate.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th>Outcome</th>
                  <th>Attainment</th>
                  <th>Target</th>
                  <th>Evidence explanation</th>
                </tr>
              </thead>
              <tbody>
                {[...data.attainment.clos, ...data.attainment.plos].map((x) => (
                  <tr key={x.code}>
                    <td>{x.code}</td>
                    <td>
                      {x.percentage === null
                        ? "Incomplete"
                        : `${x.percentage.toFixed(2)}%`}
                    </td>
                    <td>
                      {x.attained === null
                        ? "Review required"
                        : x.attained
                          ? "Met"
                          : "Not met"}
                    </td>
                    <td className="text-body-sm text-on-surface-muted">
                      {x.explanation}
                      {/* Snapshots approved before obe-attainment-v2 have no assessedStudents; fall back to the roster. */}
                      {x.assessedQuestions?.length > 0 && <span className="block">Questions: {x.assessedQuestions.join(", ")} · {x.attainedStudents}/{x.assessedStudents ?? x.rosterSize} assessed students attained{x.excludedStudents > 0 ? ` (${x.excludedStudents} excused or withdrawn excluded)` : ""}.</span>}
                      {Number.isFinite(x.studentAttainmentPercentage) && <span className="block">Student level: {x.attainedStudents}/{x.assessedStudents} students attained this PLO ({x.studentAttainmentPercentage.toFixed(2)}%).</span>}
                      {x.contributions?.length > 0 && <span className="block">Contributions: {x.contributions.map((item) => `${item.cloCode} ${item.percentage === null ? "incomplete" : `${item.percentage.toFixed(2)}%`} × ${item.strength}`).join("; ")}.</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Paper check: {data.scrutiny.totalMarks} total marks. Unassessed
            CLOs: {data.scrutiny.unassessedClos.join(", ") || "none"}. Unmapped
            CLOs: {data.scrutiny.unmappedClos.join(", ") || "none"}.
          </p>
          <p className="text-body-sm text-on-surface-muted">
            Structural checks and agent recommendations do not replace academic
            scrutiny or constitute HEC/PEC certification.
          </p>
        </section>
      )}
      <section className="space-y-sm" aria-labelledby="obe-agent-heading">
        <h3 id="obe-agent-heading" className="text-headline-sm">
          Governed OBE agent workflows
        </h3>
        <p className="text-body-sm text-on-surface-muted">
          Evidence, quality-assurance, improvement and accreditation agents
          analyze only the saved revision. An authorized person must review every
          result.
        </p>
        <div className="flex flex-wrap gap-sm">
          <button
            className={buttonClass}
            disabled={!data.file || dirty}
            onClick={() =>
              run(async () => {
                await api.runObeWorkflow(id, "course_review");
                await load();
              })
            }
          >
            Run course review agents
          </button>
          <button
            className={buttonClass}
            disabled={!data.file || dirty}
            onClick={() =>
              run(async () => {
                await api.runObeWorkflow(id, "accreditation_review");
                await load();
              })
            }
          >
            Run accreditation readiness agents
          </button>
        </div>
        {administrative && workflows.some((w) => w.state === "awaiting_review") && (
          <Field
            label="Human review reason"
            value={reviewReason}
            onChange={(e) => setReviewReason(e.target.value)}
          />
        )}
        {!workflows.length && <p>No agent workflow has been run.</p>}
        {workflows.map((workflow) => {
          const qa = workflow.agentResults.agents.find(
            (agent) => agent.agent === "quality_assurance",
          );
          const improvement = workflow.agentResults.agents.find(
            (agent) => agent.agent === "continuous_improvement",
          );
          const accreditation = workflow.agentResults.agents.find(
            (agent) => agent.agent === "accreditation",
          );
          return (
            <article key={workflow.id} className="surface-card rounded-md p-md space-y-xs">
              <h4 className="font-semibold">
                {workflow.workflowType.replaceAll("_", " ")} · {workflow.state}
              </h4>
              <p>
                Source revision {workflow.sourceRevision} · QA {qa.passed ? "passed" : "needs attention"}
              </p>
              {workflow.agentResults.preflight?.evidenceSufficiency && <p className="text-body-sm">Evidence sufficiency: {workflow.agentResults.preflight.evidenceSufficiency.satisfied}/{workflow.agentResults.preflight.evidenceSufficiency.total} · Rule-based uncertainty: {workflow.agentResults.preflight.uncertainty.level}</p>}
              {workflow.agentResults.preflight?.evidenceSufficiency?.failedChecks?.length > 0 && <p className="text-body-sm text-on-surface-muted">Evidence limitations: {workflow.agentResults.preflight.evidenceSufficiency.failedChecks.join(", ").replaceAll(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}.</p>}
              {workflow.agentResults.orchestrator === "langgraph" && <p className="text-body-sm text-on-surface-muted">LangGraph · {workflow.agentResults.modelProvider} {workflow.agentResults.model}</p>}
              {workflow.agentResults.claimCheck && (workflow.agentResults.claimCheck.passed
                ? <p className="text-body-sm">Number check: passed ({workflow.agentResults.claimCheck.checkedClaims} stated percentage(s) match the calculation).</p>
                : <div role="alert" className="text-body-sm"><p className="font-semibold">Number check: {workflow.agentResults.claimCheck.issues.length} statement(s) do not match this course file. Treat them as unverified.</p>
                    <ul className="list-disc pl-lg">{workflow.agentResults.claimCheck.issues.map((issue, n) => <li key={n}>“{issue.text}” — {issue.problem}.</li>)}</ul></div>)}
              {workflow.agentResults.inputCheck?.flagged && (
                <div role="alert" className="text-body-sm"><p className="font-semibold">Input check: {workflow.agentResults.inputCheck.flags.length} course-file text(s) read like instructions to the AI. Check that the review was not steered by them.</p>
                  <ul className="list-disc pl-lg">{workflow.agentResults.inputCheck.flags.map((flag, n) => <li key={n}>{flag.path}: “{flag.excerpt}”</li>)}</ul></div>)}
              {qa.findings.map((finding) => <p key={finding}>{finding}</p>)}
              {improvement.recommendations.map((item) => (
                <p key={item.code}>{item.message}</p>
              ))}
              {accreditation.gaps?.map((gap) => (
                <p key={gap}>Accreditation evidence gap: {gap}</p>
              ))}
              {workflow.decisionReason && <p>Review: {workflow.decisionReason}</p>}
              <details className="rounded-md border border-border-subtle bg-surface-elevated p-sm">
                <summary className="cursor-pointer font-semibold">View workflow audit details</summary>
                <dl className="mt-sm grid gap-xs text-body-sm sm:grid-cols-2">
                  <div><dt className="font-semibold">Requested by</dt><dd>{workflow.requestedBy || "Unavailable"}</dd></div>
                  <div><dt className="font-semibold">Reviewed by</dt><dd>{workflow.reviewedBy || "Awaiting review"}</dd></div>
                  <div><dt className="font-semibold">Agent / prompt</dt><dd>{workflow.agentVersion || "legacy"} / {workflow.promptVersion || "legacy"}</dd></div>
                  <div><dt className="font-semibold">Model</dt><dd>{workflow.modelProvider || "legacy"} / {workflow.modelName || "not recorded"}</dd></div>
                  <div><dt className="font-semibold">Calculation / policy</dt><dd>{workflow.calculationVersion || "legacy"} / {workflow.policyVersion ?? "unassigned"}</dd></div>
                  <div><dt className="font-semibold">Duration</dt><dd>{Number.isInteger(workflow.durationMs) ? `${workflow.durationMs} ms` : "Not recorded"}</dd></div>
                  <div className="sm:col-span-2"><dt className="font-semibold">Correlation ID</dt><dd className="break-all font-mono text-caption">{workflow.correlationId || "Not recorded"}</dd></div>
                  <div className="sm:col-span-2"><dt className="font-semibold">Input hash</dt><dd className="break-all font-mono text-caption">{workflow.inputHash || "Not recorded"}</dd></div>
                  <div className="sm:col-span-2"><dt className="font-semibold">Verification</dt><dd>{workflow.agentResults.verification?.passed ? "Passed" : "Needs review"}{workflow.agentResults.verification?.unsupportedAgents?.length ? ` · Unsupported citations: ${workflow.agentResults.verification.unsupportedAgents.join(", ")}` : ""}</dd></div>
                  <div className="sm:col-span-2"><dt className="font-semibold">Cited evidence</dt><dd>{[...new Set(workflow.agentResults.agents.flatMap((agent) => agent.evidenceIds || []))].join(", ") || "No citations recorded"}</dd></div>
                </dl>
              </details>
              {administrative && workflow.state === "awaiting_review" && (
                <div className="flex flex-wrap gap-sm">
                  {["approve", "reject"].map((decision) => (
                    <button
                      key={decision}
                      className={decision === "approve" ? "btn-primary min-h-[44px] px-md rounded-md" : "btn-secondary min-h-[44px] px-md rounded-md text-status-error hover:bg-status-error-bg"}
                      disabled={!reviewReason.trim()}
                      onClick={() =>
                        run(async () => {
                          await api.reviewObeWorkflow(
                            id,
                            workflow.id,
                            decision,
                            reviewReason,
                          );
                          setReviewReason("");
                          await load();
                        })
                      }
                    >
                      {decision === "approve" ? "Accept review" : "Reject review"}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </section>
      <OfferingEvidence id={id} administrative={administrative} execute={run} />
    </div>
  );
}
function Assessments({ id, run }) {
  const [data, setData] = useState(null),
    [reason, setReason] = useState(""),
    [drafts, setDrafts] = useState({});
  const load = async () => setData(await api.get(id, "assessments"));
  useEffect(() => {
    run(load);
  }, [id]);
  if (!data) return <p role="status">Loading assessments…</p>;
  return (
    <div className="space-y-md">
      <p>
        {data.policyId
          ? "Approved policy applied."
          : "Legacy grading scheme: maxima preserved; confirm suitability with your institution."}{" "}
        Total maximum: {Object.values(data.maximums).reduce((a, b) => a + b, 0)}
        .
      </p>
      <Field
        label="Reason for an administrative correction after the editing window"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr>
              <th>Student</th>
              {Object.entries(data.maximums).map(([code, max]) => (
                <th key={code}>
                  {code} / {max}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.students.map((s) => (
              <tr key={s.id}>
                <th>
                  {s.registration_number} · {s.name}
                </th>
                {Object.entries(data.maximums).map(([code, max]) => {
                  const key = `${s.id}:${code}`;
                  return (
                    <td key={code}>
                      <input
                        aria-label={`${s.name}: ${code}`}
                        className={inputClass}
                        type="number"
                        min="0"
                        max={max}
                        step="any"
                        value={
                          drafts[key] ??
                          data.scores.find(
                            (x) =>
                              x.student_id === s.id &&
                              x.component_code === code,
                          )?.score ??
                          ""
                        }
                        onChange={(e) =>
                          setDrafts({ ...drafts, [key]: e.target.value })
                        }
                      />
                      <button
                        className={primaryButtonClass}
                        disabled={
                          drafts[key] === undefined || drafts[key] === ""
                        }
                        onClick={() =>
                          run(async () => {
                            await api.save(id, "assessments", {
                              studentId: s.id,
                              componentCode: code,
                              score: Number(drafts[key]),
                              reason,
                            });
                            setDrafts((d) => {
                              const n = { ...d };
                              delete n[key];
                              return n;
                            });
                            await load();
                          })
                        }
                      >
                        Save {code}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-sm">
        {!data.submission && <button
          className={primaryButtonClass}
          onClick={() => run(async () => { await api.submit(id); await load(); })}
        >Submit results</button>}
        <button
          className={buttonClass}
          onClick={() => run(() => api.download(id, "assessments", "csv"))}
        >
          Export CSV
        </button>
      </div>
      {data.submission && (
        <StatusBanner type="success" message={`Results submitted. Saved mark changes apply immediately; no second submission is required. Edit window ends ${new Date(data.submission.editable_until).toLocaleString()}.`} />
      )}
    </div>
  );
}
function Attendance({ id, run }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    run(async () => setData(await api.get(id, "attendance")));
  }, [id]);
  if (!data)
    return (
      <p>
        Attendance summary requires an approved policy assigned before sessions
        begin.
      </p>
    );
  return (
    <div className="space-y-md">
      <p>
        Minimum attendance: {data.rules.minimumAttendance}%. Basis:{" "}
        {data.rules.basis}. Only finalized records count; pending records
        prevent a final eligibility decision.
      </p>
      <p>
        Policy source:{" "}
        <strong>
          {data.policySource === "system_default"
            ? "System default (no approved policy assigned)"
            : "Approved institution policy"}
        </strong>
      </p>
      {data.policySource === "system_default" && <StatusBanner type="warning" message={`This offering uses the system default of ${data.rules.minimumAttendance}% minimum attendance, not an approved institution policy. An organization or department administrator can publish and assign an approved policy version.`} />}
      {data.evidence && (
        <p>
          Attendance evidence: {data.evidence.presentByCamera} attended record(s) backed by a camera match, {data.evidence.presentByManual} entered manually
          {data.evidence.manualSharePercentage === null
            ? "."
            : ` (manual entry share ${data.evidence.manualSharePercentage.toFixed(1)}%).`}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr>
              <th>Student</th>
              <th>Classes</th>
              <th>Present</th>
              <th>Absent</th>
              <th>Attended · camera match</th>
              <th>Attended · manual entry</th>
              <th>Attendance</th>
              <th>Pending</th>
              <th>Eligibility</th>
            </tr>
          </thead>
          <tbody>
            {data.students.map((s) => (
              <tr key={s.id}>
                <td className={s.eligible === false ? "font-semibold text-status-error" : s.eligible === true ? "font-semibold text-status-success" : ""}>
                  {s.registration_number} · {s.name}
                </td>
                <td>{s.totalClasses}</td>
                <td className="text-status-success">{s.totalPresent}</td>
                <td className="text-status-error">{s.totalAbsent}</td>
                <td>{s.presentByCamera}</td>
                <td>{s.presentByManual}</td>
                <td>
                  {s.percentage === null
                    ? "No finalized sessions"
                    : `${s.percentage.toFixed(2)}%`}
                </td>
                <td>{s.pending}</td>
                <td>
                  {s.eligible === null
                    ? "Pending review"
                    : s.eligible
                      ? "Meets threshold"
                      : "Below threshold"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        className={buttonClass}
        onClick={() => run(() => api.download(id, "attendance", "csv"))}
      >
        Export attendance CSV
      </button>
    </div>
  );
}
function Policy({ id, run, refresh }) {
  const [policies, setPolicies] = useState([]),
    [selected, setSelected] = useState(""),
    [name, setName] = useState(""),
    [source, setSource] = useState("");
  const [rules, setRules] = useState({
    minimumAttendance: 75,
    basis: "session",
    lateCredit: 1,
    excused: "exclude",
    editHours: 48,
    lecture: {},
    lab: {},
    obe: { studentTarget: 50, cohortTarget: 60, directWeight: 1, indirectWeight: 0, mappingMethod: "strength_weighted", requireModeration: true },
  });
  const [components, setComponents] = useState({ lecture: "", lab: "" });
  const load = async () => setPolicies((await api.policies()).policies);
  useEffect(() => {
    run(load);
  }, []);
  return (
    <section className="space-y-md">
      <h3 className="text-headline-sm">Academic policy versions</h3>
      <p>
        Assign a policy before the first session, score or OBE file. Existing
        records lock the offering’s policy.
      </p>
      <label>
        Available policies
        <select
          className={inputClass}
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">Select approved policy</option>
          {policies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · v{p.version}
            </option>
          ))}
        </select>
      </label>
      <button
        disabled={!selected}
        className={buttonClass}
        onClick={() =>
          run(async () => {
            await api.assignPolicy(id, selected);
            await refresh();
          })
        }
      >
        Assign policy
      </button>
      <details>
        <summary className="cursor-pointer min-h-[44px]">
          Publish a new policy version (institution administrators)
        </summary>
        <div className="space-y-md mt-md">
          <Field
            label="Policy name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label="Approved institutional source / reference"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
          <Field
            label="Minimum attendance (%)"
            type="number"
            value={rules.minimumAttendance}
            onChange={(e) =>
              setRules({
                ...rules,
                minimumAttendance:
                  e.target.value === "" ? "" : Number(e.target.value),
              })
            }
          />
          <label>
            Attendance basis
            <select
              className={inputClass}
              value={rules.basis}
              onChange={(e) => setRules({ ...rules, basis: e.target.value })}
            >
              <option value="session">Sessions</option>
              <option value="hours">Hours</option>
            </select>
          </label>
          <Field
            label="Late attendance credit (0–1)"
            type="number"
            min="0"
            max="1"
            step="0.1"
            value={rules.lateCredit}
            onChange={(e) =>
              setRules({ ...rules, lateCredit: Number(e.target.value) })
            }
          />
          <label>
            Excused absence treatment
            <select
              className={inputClass}
              value={rules.excused}
              onChange={(e) => setRules({ ...rules, excused: e.target.value })}
            >
              {["exclude", "present", "absent"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <Field
            label="Editing window (hours)"
            type="number"
            value={rules.editHours}
            onChange={(e) =>
              setRules({ ...rules, editHours: Number(e.target.value) })
            }
          />
          <div className="grid gap-md sm:grid-cols-2">
            <Field label="Individual CLO target (%)" type="number" min="0" max="100" value={rules.obe.studentTarget} onChange={(e) => setRules({ ...rules, obe: { ...rules.obe, studentTarget: Number(e.target.value) } })} />
            <Field label="Cohort attainment target (%)" type="number" min="0" max="100" value={rules.obe.cohortTarget} onChange={(e) => setRules({ ...rules, obe: { ...rules.obe, cohortTarget: Number(e.target.value) } })} />
            <Field label="Direct assessment weight (0–1)" type="number" min="0" max="1" step="0.05" value={rules.obe.directWeight} onChange={(e) => setRules({ ...rules, obe: { ...rules.obe, directWeight: Number(e.target.value), indirectWeight: 1 - Number(e.target.value) } })} />
            <Field label="Indirect assessment weight (calculated)" type="number" disabled value={rules.obe.indirectWeight} />
          </div>
          {["lecture", "lab"].map((type) => (
            <Area
              key={type}
              label={`${type} components: one code,maximum per line`}
              placeholder="mid,25"
              value={components[type]}
              onChange={(e) =>
                setComponents({ ...components, [type]: e.target.value })
              }
            />
          ))}
          <button
            className={buttonClass}
            onClick={() =>
              run(async () => {
                const parsed = { ...rules };
                for (const type of ["lecture", "lab"]) {
                  const rows = components[type]
                    .trim()
                    .split("\n")
                    .map((line) => line.split(",").map((s) => s.trim()));
                  if (
                    rows.some((r) => r.length !== 2) ||
                    new Set(rows.map((r) => r[0])).size !== rows.length
                  )
                    throw new Error(
                      "Each component needs a unique code and maximum.",
                    );
                  parsed[type] = Object.fromEntries(
                    rows.map(([c, m]) => [c, Number(m)]),
                  );
                }
                await api.createPolicy({ name, source, rules: parsed });
                await load();
              })
            }
          >
            Publish immutable version
          </button>
        </div>
      </details>
    </section>
  );
}
export default function AcademicWorkspace({ module = "obe" }) {
  useObeWorkspacePosition(module);
  const { role } = useAuth(),
    administrative = ["org_admin", "department_admin"].includes(role);
  const [courses, setCourses] = useState([]),
    [id, setId] = useState(() => {
      const linkedOffering = new URLSearchParams(window.location.search).get("offering") || "";
      if (linkedOffering) return linkedOffering;
      if (module !== "obe") return "";
      try { return window.sessionStorage.getItem(OBE_OFFERING_KEY) || ""; } catch { return ""; }
    }),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [students, setStudents] = useState(""),
    [reload, setReload] = useState(0);
  const run = async (fn, successMessage = "") => {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await fn();
      if (successMessage) setMessage(successMessage);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => setCourses((await api.offerings()).offerings);
  useEffect(() => {
    run(refresh);
  }, []);
  useEffect(() => {
    if (module !== "obe") return;
    try { window.sessionStorage.setItem(OBE_OFFERING_KEY, id); } catch { /* Session storage can be disabled. */ }
  }, [id, module]);
  useEffect(() => {
    if (courses.length && id && !courses.some((course) => course.id === id)) setId("");
  }, [courses, id]);
  const selected = courses.find((c) => c.id === id);
  return (
    <div className="mx-auto max-w-6xl space-y-lg">
      <header className="overflow-hidden rounded-xl border border-border-subtle bg-surface-elevated">
        <div className="flex flex-col gap-lg p-lg lg:flex-row lg:items-end lg:justify-between"><div className="space-y-xs"><p className="text-label-sm font-semibold uppercase tracking-[0.14em] text-primary">Academic quality workspace</p><h1 className="text-display-lg">
          {module === "obe"
            ? "Outcome based education"
            : module === "assessments"
              ? "Assessments"
              : "Attendance reports"}
        </h1>
        <p className="text-body-sm text-on-surface-muted">
          {module === "obe"
            ? "Manage course outcomes, evidence and academic approval within SSMS."
            : "Manage records in your authorized institution and course scope."}
        </p></div>{module === "obe" && <div className="flex items-center gap-sm rounded-lg bg-primary-soft px-md py-sm text-body-sm text-primary"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /><span>Governed academic records</span></div>}</div>
        {module === "obe" && <div className="grid border-t border-border-subtle bg-surface-base sm:grid-cols-3" aria-label="OBE workflow"><div className="flex items-center gap-sm border-b border-border-subtle px-md py-sm sm:border-b-0 sm:border-r"><span className="font-semibold text-primary">01</span><span className="text-body-sm">Define outcomes</span><ChevronRight className="ml-auto h-4 w-4 text-on-surface-muted" aria-hidden="true" /></div><div className="flex items-center gap-sm border-b border-border-subtle px-md py-sm sm:border-b-0 sm:border-r"><span className="font-semibold text-primary">02</span><span className="text-body-sm">Collect evidence</span><ChevronRight className="ml-auto h-4 w-4 text-on-surface-muted" aria-hidden="true" /></div><div className="flex items-center gap-sm px-md py-sm"><span className="font-semibold text-primary">03</span><span className="text-body-sm">Review & improve</span></div></div>}
      </header>
      {module === "obe" && (role === "teacher"
        ? <details className="flat-card p-md"><summary className="min-h-[44px] cursor-pointer py-sm font-semibold">Program governance (programs, specifications, references) — open to view</summary><div className="mt-md"><ObeGovernance execute={run} /></div></details>
        : <ObeGovernance execute={run} />)}
      {error && <StatusBanner type="error" message={error} />}{" "}
      {message && <p role="status">{message}</p>}{" "}
      {busy && <p role="status">Working…</p>}
      <label className="block rounded-xl border border-border-subtle bg-surface-elevated p-md shadow-level-1">
        <span className="mb-sm flex items-center gap-sm font-semibold"><BookOpenCheck className="h-5 w-5 text-primary" aria-hidden="true" />Course offering</span>
        <select
          className={inputClass}
          value={id}
          onChange={(e) => {
            if (
              id &&
              !window.confirm("Switch course? Unsaved edits will be lost.")
            )
              return;
            setId(e.target.value);
            setError("");
          }}
        >
          <option value="">Select a course offering to continue…</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.title} · {c.teacher_name} · {c.semester}
            </option>
          ))}
        </select>
      </label>
      {/* A22/A24: say why the list is empty and give each role its next step. */}
      {!courses.length && !busy && (
        <div className="rounded-xl border border-border-subtle border-l-4 border-l-primary bg-surface-elevated p-md text-body-sm">
          <p className="font-semibold">No course offerings in your scope yet.</p>
          <p className="mt-xs text-on-surface-muted">
            {role === "teacher"
              ? "Your department administrator assigns course offerings to your teacher profile. They appear here once assigned."
              : "Create the course offering and assign a teacher in Administration. It then appears here for marks, attendance and OBE."}
          </p>
          <Link to={role === "teacher" ? "/teaching" : "/administration"} className="btn-secondary mt-sm inline-flex min-h-[44px] items-center rounded-md px-md">
            {role === "teacher" ? "Open my classes" : "Open Administration"}
          </Link>
        </div>
      )}
      {courses.length > 0 && !id && !busy && (
        <p className="text-body-sm text-on-surface-muted">Choose a course offering above to see its {module === "obe" ? "course file and attainment" : module === "attendance" ? "attendance against the policy target" : "marks and their maximums"}.</p>
      )}
      {id && (
        <fieldset disabled={busy} className="space-y-lg min-w-0">
          <p>
            Teacher: {selected?.teacher_name} ·{" "}
            {selected?.policy_name
              ? `${selected.policy_name} · version ${selected.policy_version}`
              : "No policy assigned"}
          </p>
          <section className="flat-card p-lg">
            {module === "obe" ? (
              <Obe
                key={`${id}:${reload}`}
                id={id}
                administrative={administrative}
                run={run}
              />
            ) : module === "assessments" ? (
              <Assessments key={`${id}:${reload}`} id={id} run={run} />
            ) : (
              <Attendance key={`${id}:${reload}`} id={id} run={run} />
            )}
          </section>
          {administrative && (
            <section className="flat-card p-lg space-y-lg">
              <Policy key={id} id={id} run={run} refresh={refresh} />
              <details>
                <summary className="cursor-pointer min-h-[44px]">
                  Enroll students without biometrics
                </summary>
                <Area
                  label="One registration number,name per line (up to 200)"
                  value={students}
                  onChange={(e) => setStudents(e.target.value)}
                />
                <button
                  className={buttonClass}
                  onClick={() =>
                    run(async () => {
                      const rows = students
                        .trim()
                        .split("\n")
                        .map((line) => {
                          const n = line.indexOf(",");
                          if (n < 1)
                            throw new Error(
                              "Use registration number,name per line.",
                            );
                          return {
                            registrationNumber: line.slice(0, n).trim(),
                            name: line.slice(n + 1).trim(),
                          };
                        });
                      const result = await api.enroll(id, rows);
                      setStudents("");
                      setMessage(`${result.enrolled} students enrolled.`);
                      setReload((x) => x + 1);
                    })
                  }
                >
                  Enroll students
                </button>
              </details>
            </section>
          )}
        </fieldset>
      )}
    </div>
  );
}
