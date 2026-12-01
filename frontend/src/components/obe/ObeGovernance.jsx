import React, { useEffect, useState } from "react";
import { BookOpenCheck, CheckCircle2, FileCheck2, GraduationCap, Layers3 } from "lucide-react";
import { academicApi as api } from "../../academic-api.js";
import { ACTIVITY_ATTRIBUTES, blankRow, cloRowFromTemplate, courseSpecificationPayload, GRADUATE_ATTRIBUTES, KNOWLEDGE_PROFILE, levelsFor, OBE_DOMAINS, PROBLEM_ATTRIBUTES, programReportQuery, programVersionPayload, rowsFromLines } from "../../lib/obeProgramForm.js";
import RowEditor from "./RowEditor.jsx";
import ProgramQualityRecords from "./ProgramQualityRecords.jsx";

const inputClass = "input-flat min-h-[46px] w-full rounded-lg px-md";
const buttonClass = "btn-primary inline-flex min-h-[44px] items-center justify-center rounded-lg px-lg disabled:opacity-50";
const DEEP_LEARNING_TEMPLATE = Object.freeze({
  source: "HEC Computer Science Curriculum 2025 — Deep Learning course outcomes; subject to institutional Board of Studies/QEC approval.",
  outline: "Foundations of artificial neural networks; activation and loss functions; forward propagation and backpropagation; optimization and regularization; convolutional and recurrent neural networks; transfer learning; implementation with a modern deep-learning framework; model evaluation, interpretation, responsible use, and improvement for real-world classification problems.",
  clos: [
    "CLO1 | Explain neural-network fundamentals, activation functions, loss functions, forward propagation, and backpropagation | cognitive | C2 | PLO1 | 3",
    "CLO2 | Design a suitable artificial neural network architecture for a defined problem | cognitive | C3 | PLO3 | 3",
    "CLO3 | Implement and train a deep-learning model using an appropriate modern framework | cognitive | C3 | PLO5 | 3",
    "CLO4 | Analyze model results using appropriate evaluation metrics and recommend evidence-based improvements | cognitive | C4 | PLO2 | 3",
  ].join("\n"),
  weeklyPlan: [
    "1 | Deep learning overview and applications", "2 | Perceptrons and multilayer neural networks", "3 | Activation functions and loss functions", "4 | Forward propagation and backpropagation", "5 | Gradient-based optimization", "6 | Regularization, normalization, and dropout", "7 | Convolutional neural networks", "8 | CNN implementation and mid-course review", "9 | Sequence models, RNNs, and LSTMs", "10 | Autoencoders and representation learning", "11 | Transfer learning and fine-tuning", "12 | Data preparation and responsible model development", "13 | Evaluation metrics and error analysis", "14 | Hyperparameter tuning and model improvement", "15 | Applied project development", "16 | Project evaluation and course review",
  ].join("\n"),
  assessmentBlueprint: [
    "QZ1 | quiz | CLO1 | 10 | C2 | 0.10", "AS1 | assignment | CLO2 | 10 | C3 | 0.10", "MID1 | midterm | CLO1 | 10 | C2 | 0.10", "MID2 | midterm | CLO2 | 10 | C3 | 0.10", "LAB1 | laboratory | CLO3 | 15 | C3 | 0.15", "PRJ1 | project | CLO3 | 12 | C3 | 0.12", "PRJ2 | project | CLO4 | 8 | C4 | 0.08", "FIN1 | final | CLO1 | 5 | C2 | 0.05", "FIN2 | final | CLO2 | 10 | C3 | 0.10", "FIN3 | final | CLO4 | 10 | C4 | 0.10",
  ].join("\n"),
});

function useSessionForm(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(key) || "null") || {};
      // Keep only saved fields whose shape matches (old drafts stored rows as text).
      const compatible = Object.fromEntries(Object.entries(saved).filter(([field, value]) => field in initialValue && Array.isArray(value) === Array.isArray(initialValue[field])));
      return { ...initialValue, ...compatible };
    } catch { return initialValue; }
  });
  useEffect(() => { try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Session storage can be disabled. */ } }, [key, value]);
  return [value, setValue];
}

function Field({ label, hint, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-semibold text-on-surface">{label}</span><input className={inputClass} {...props} />{hint && <span className="block text-caption text-on-surface-muted">{hint}</span>}</label>;
}
function Area({ label, hint, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-semibold text-on-surface">{label}</span><textarea className={`${inputClass} py-md font-mono text-[13px] leading-6`} rows={4} {...props} />{hint && <span className="block text-caption text-on-surface-muted">{hint}</span>}</label>;
}
function Select({ label, children, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-semibold text-on-surface">{label}</span><select className={inputClass} {...props}>{children}</select></label>;
}

function WorkflowSection({ number, title, description, icon: Icon, children, open = false }) {
  const storageKey = `irid.obe.workflow.${number}.open`;
  const [expanded, setExpanded] = useState(() => {
    try { const saved = window.sessionStorage.getItem(storageKey); return saved === null ? open : saved === "true"; } catch { return open; }
  });
  return <details open={expanded} onToggle={(event) => { const next = event.currentTarget.open; setExpanded(next); try { window.sessionStorage.setItem(storageKey, String(next)); } catch { /* Session storage can be disabled. */ } }} className="group overflow-hidden rounded-xl border border-border-subtle bg-surface-card shadow-level-1">
    <summary className="flex min-h-[72px] cursor-pointer list-none items-center gap-md px-md py-sm transition-colors hover:bg-surface-hover [&::-webkit-details-marker]:hidden">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><Icon className="h-5 w-5" aria-hidden="true" /></span>
      <span className="min-w-0 flex-1"><span className="block text-caption font-semibold uppercase tracking-[0.12em] text-primary">Step {number}</span><span className="block text-body-lg font-semibold text-on-surface">{title}</span><span className="block text-body-sm font-normal text-on-surface-muted">{description}</span></span>
      <span className="text-xl text-on-surface-muted transition-transform group-open:rotate-45" aria-hidden="true">+</span>
    </summary>
    <div className="border-t border-border-subtle bg-surface-elevated p-md sm:p-lg">{children}</div>
  </details>;
}

function ProgramForm({ data, execute, reload }) {
  const [form, setForm] = useState({ departmentId: "", code: "", name: "", awardLevel: "Bachelor of Science" });
  return <form className="grid gap-md md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); execute(async () => { await api.createProgram(form); setForm({ ...form, code: "", name: "" }); await reload(); }, "Program created as a governed record."); }}>
    <Select label="Department" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}><option value="">Select department</option>{data.departments.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select>
    <Field label="Program code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="BSSE" />
    <Field label="Program name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Software Engineering" />
    <Field label="Award level" required value={form.awardLevel} onChange={(e) => setForm({ ...form, awardLevel: e.target.value })} placeholder="e.g. Bachelor of Science" hint="Enter the exact award title used by your institution." />
    <button className={buttonClass}>Create program</button>
  </form>;
}

const options = (values, label = (value) => value) => values.map((value) => ({ value, label: label(value) }));

function ProgramVersionForm({ data, execute, reload }) {
  const [form, setForm] = useSessionForm("irid.obe.program-version.draft", { programId: "", effectiveFrom: "", source: "", accreditationBody: "other", mission: "", peos: [blankRow.peo()], plos: [blankRow.plo()], curriculum: [blankRow.curriculum()] });
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const program = data.programs.find((item) => item.id === form.programId);
  const courses = data.courses.filter((item) => !program || item.department_id === program.department_id);
  const ploCodes = form.plos.map((row) => row.code.trim()).filter(Boolean);
  const pec = form.accreditationBody === "PEC";
  const submit = (event) => { event.preventDefault(); execute(async () => {
    await api.createProgramVersion(form.programId, programVersionPayload(form)); await reload();
  }, "Program version saved as a draft."); };
  return <form className="space-y-md" onSubmit={submit}>
    <div className="grid gap-md md:grid-cols-3"><Select label="Program" required value={form.programId} onChange={(e) => setForm({ ...form, programId: e.target.value })}><option value="">Select program</option>{data.programs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select><Field label="Effective from" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /><Select label="Accreditation body" value={form.accreditationBody} onChange={(e) => setForm({ ...form, accreditationBody: e.target.value })}><option value="other">Not specified</option><option value="HEC">HEC</option><option value="PEC">PEC (engineering)</option></Select></div>
    <Field label="Approved source" required value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="e.g. Board of Studies minutes BOS-2026-04" hint="Reference the approved board, committee minutes, or curriculum document." />
    <Area label={pec ? "Program mission (required for PEC)" : "Program mission"} value={form.mission} onChange={(e) => setForm({ ...form, mission: e.target.value })} hint="The mission the PEOs derive from." />
    <RowEditor label="PLOs" rows={form.plos} onChange={set("plos")} newRow={blankRow.plo} addLabel="Add PLO"
      hint={pec ? "PEC: every PLO needs a graduate attribute, and all 12 (GA1–GA12) must be covered." : "Program learning outcomes."}
      columns={[
        { key: "code", label: "Code", placeholder: "PLO1" },
        { key: "description", label: "Description", placeholder: "Engineering knowledge" },
        { key: "domain", label: "Domain", type: "select", options: options(OBE_DOMAINS) },
        { key: "graduateAttribute", label: "Graduate attribute", type: "select", placeholder: pec ? "Choose" : "None", options: options(GRADUATE_ATTRIBUTES) },
      ]} />
    <RowEditor label="PEOs" rows={form.peos} onChange={set("peos")} newRow={blankRow.peo} addLabel="Add PEO"
      hint={pec ? "PEC: tick at least one PLO for every PEO." : "Tick the PLOs that prepare graduates for each PEO."}
      columns={[
        { key: "code", label: "Code", placeholder: "PEO1" },
        { key: "description", label: "Description", placeholder: "Professional practice" },
        { key: "ploCodes", label: "Served by PLOs", type: "checks", options: options(ploCodes), empty: "Add PLOs first." },
      ]} />
    <RowEditor label="Curriculum" rows={form.curriculum} onChange={set("curriculum")} newRow={blankRow.curriculum} addLabel="Add course"
      hint="Credit hours weight each course in program attainment."
      columns={[
        { key: "courseCode", label: "Course", type: "select", placeholder: program ? "Choose course" : "Choose the program first", options: courses.map((item) => ({ value: item.code, label: `${item.code} · ${item.title}` })) },
        { key: "creditHours", label: "Credit hours", type: "number", min: 0.5, max: 12, step: 0.5, placeholder: "3" },
      ]} />
    <button className={buttonClass}>Save draft version</button>
  </form>;
}

const pct = (value) => (value === null || value === undefined ? "—" : `${Number(value).toFixed(1)}%`);
function ProgramReports({ data, execute }) {
  const [form, setForm] = useState({ programId: "", programVersionId: "", intakeYear: "", target: 60, studentTarget: 50, minCourses: 1 });
  const [report, setReport] = useState(null);
  const versions = data.programVersions.filter((item) => item.state === "published" && item.program_id === form.programId);
  const query = (extra = {}) => programReportQuery({ ...form, ...extra });
  const run = (kind) => execute(async () => {
    if (kind === "coverage") setReport({ kind, data: await api.programCoverage(form.programVersionId, query({ programVersionId: "", intakeYear: "", target: "", studentTarget: "" })) });
    if (kind === "students") setReport({ kind, data: await api.programStudents(form.programId, query({ minCourses: "" })) });
    if (kind === "peo") setReport({ kind, data: await api.programPeoAttainment(form.programId, query({ minCourses: "" })) });
    if (kind === "sar") {
      const sar = await api.programSar(form.programId, query());
      const url = URL.createObjectURL(new Blob([JSON.stringify(sar, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = `sar-data-${sar.program.code}-v${sar.programVersion.version}.json`; link.click(); URL.revokeObjectURL(url);
      setReport({ kind, data: sar });
    }
  }, kind === "sar" ? "Self-assessment data package downloaded." : "Program report refreshed.");
  return <div className="space-y-md">
    <div className="grid gap-md md:grid-cols-3">
      <Select label="Program" value={form.programId} onChange={(e) => { setForm({ ...form, programId: e.target.value, programVersionId: "" }); setReport(null); }}><option value="">Select program</option>{data.programs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select>
      <Select label="Published version" value={form.programVersionId} onChange={(e) => { setForm({ ...form, programVersionId: e.target.value }); setReport(null); }}><option value="">Latest / only version with results</option>{versions.map((item) => <option key={item.id} value={item.id}>Version {item.version} · {item.accreditation_body || "other"}</option>)}</Select>
      <Field label="Intake year (optional)" type="number" min="1950" max="2200" value={form.intakeYear} onChange={(e) => setForm({ ...form, intakeYear: e.target.value })} hint="Limit student results to one batch." />
      <Field label="Cohort target (%)" type="number" min="0" max="100" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
      <Field label="Student target (%)" type="number" min="0" max="100" value={form.studentTarget} onChange={(e) => setForm({ ...form, studentTarget: e.target.value })} />
      <Field label="Minimum assessing courses per PLO" type="number" min="1" max="50" value={form.minCourses} onChange={(e) => setForm({ ...form, minCourses: e.target.value })} hint="Institution policy for the coverage check." />
    </div>
    <div className="flex flex-wrap gap-sm">
      <button type="button" className={buttonClass} disabled={!form.programVersionId} onClick={() => run("coverage")}>Curriculum coverage</button>
      <button type="button" className={buttonClass} disabled={!form.programId} onClick={() => run("students")}>Student PLO attainment</button>
      <button type="button" className={buttonClass} disabled={!form.programId} onClick={() => run("peo")}>PEO attainment</button>
      <button type="button" className={buttonClass} disabled={!form.programId} onClick={() => run("sar")}>Download SAR data (JSON)</button>
    </div>
    {report?.kind === "coverage" && <div className="space-y-sm overflow-x-auto"><p className="text-body-sm text-on-surface-muted">{report.data.note}</p>
      <ul className="text-body-sm"><li>PLOs assessed by fewer than {report.data.minCourses} course(s): <strong>{report.data.plosBelowMinimum.join(", ") || "none"}</strong></li><li>Graduate attributes without a PLO: <strong>{report.data.graduateAttributesMissing.join(", ") || "none"}</strong></li><li>PLOs not linked to a PEO: <strong>{report.data.plosWithoutPeo.join(", ") || "none"}</strong></li><li>Knowledge profile not covered: <strong>{report.data.knowledgeProfileMissing.join(", ") || "none"}</strong></li><li>Complex problem attributes never assessed: <strong>{report.data.problemAttributesMissing.join(", ") || "none"}</strong>; activity attributes: <strong>{report.data.activityAttributesMissing.join(", ") || "none"}</strong></li></ul>
      <table className="w-full text-left"><thead><tr><th scope="col">PLO</th><th scope="col">Graduate attribute</th><th scope="col">Mapped by</th><th scope="col">Assessed by</th></tr></thead><tbody>{report.data.plos.map((item) => <tr key={item.code}><th scope="row">{item.code}</th><td>{item.graduateAttribute || "—"}</td><td>{item.mappedBy.join(", ") || "—"}</td><td>{item.assessedBy.join(", ") || "Not assessed"}</td></tr>)}</tbody></table></div>}
    {report?.kind === "students" && <div className="space-y-sm overflow-x-auto">
      {report.data.unweightedCourses.length > 0 && <p role="status" className="text-body-sm">Courses missing from the curriculum are weighted as 1 credit hour: {report.data.unweightedCourses.join(", ")}.</p>}
      <table className="w-full text-left"><thead><tr><th scope="col">PLO</th><th scope="col">Students assessed</th><th scope="col">Students attaining (≥ {report.data.studentTarget}%)</th><th scope="col">Share attaining</th><th scope="col">Cohort target met</th></tr></thead><tbody>{report.data.plos.map((item) => <tr key={item.code}><th scope="row">{item.code}</th><td>{item.assessedStudents}</td><td>{item.attainedStudents}</td><td>{pct(item.studentAttainmentPercentage)}</td><td>{item.attained ? "Yes" : "No"}</td></tr>)}</tbody></table>
      <table className="w-full text-left"><thead><tr><th scope="col">Student</th>{report.data.plos.map((item) => <th key={item.code} scope="col">{item.code}</th>)}</tr></thead><tbody>{report.data.students.map((student) => <tr key={student.studentId}><th scope="row">{student.registrationNumber || student.studentId} · {student.name || ""}</th>{report.data.plos.map((plo) => { const row = student.plos.find((item) => item.code === plo.code); return <td key={plo.code}>{row ? `${pct(row.percentage)} ${row.attained ? "· attained" : "· not attained"}` : "—"}</td>; })}</tr>)}</tbody></table>
      {!report.data.students.length && <p role="status">No approved course-file results for this selection.</p>}</div>}
    {report?.kind === "peo" && <div className="space-y-sm overflow-x-auto"><p className="text-body-sm text-on-surface-muted">{report.data.note}</p>
      <table className="w-full text-left"><thead><tr><th scope="col">PEO</th><th scope="col">Mapped PLOs</th><th scope="col">Direct (mapped PLO cohorts)</th><th scope="col">Alumni survey</th><th scope="col">Employer survey</th></tr></thead><tbody>{report.data.peos.map((item) => <tr key={item.code}><th scope="row">{item.code}</th><td>{item.ploCodes.join(", ") || "Not mapped"}</td><td>{pct(item.directFromPlos)}{item.plosWithoutResults.length ? ` (no results: ${item.plosWithoutResults.join(", ")})` : ""}</td><td>{item.indirect.alumni ? `${pct(item.indirect.alumni.percentage)} · ${item.indirect.alumni.responses} responses` : "No survey"}</td><td>{item.indirect.employer ? `${pct(item.indirect.employer.percentage)} · ${item.indirect.employer.responses} responses` : "No survey"}</td></tr>)}</tbody></table></div>}
    {report?.kind === "sar" && <p role="status" className="text-body-sm">{report.data.disclaimer}</p>}
  </div>;
}

function GovernanceRegister({ data, execute, reload }) {
  return <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th scope="col">Governed record</th><th scope="col">Version</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>{data.programVersions.map((item) => <tr key={item.id}><th scope="row">{item.program_code} · {item.program_name}</th><td>{item.version}</td><td>{item.state}</td><td>{item.state === "draft" ? <button className={buttonClass} onClick={() => execute(async () => { await api.publishProgramVersion(item.id, "Reviewed and authorized for institutional use."); await reload(); }, "Program version published.")}>Publish</button> : "Immutable"}</td></tr>)}</tbody></table>{!data.programVersions.length && <p role="status" className="py-md text-on-surface-muted">No program versions yet. Create a program, then add its first controlled version.</p>}</div>;
}

function CourseSpecificationForm({ data, execute, reload }) {
  const [form, setForm] = useSessionForm("irid.obe.course-specification.draft", { courseId: "", programVersionId: "", source: "", outline: "", clos: [blankRow.clo()], weeklyPlan: [blankRow.week(1)], assessmentBlueprint: [blankRow.blueprint()] });
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const published = data.programVersions.filter((item) => item.state === "published");
  const version = published.find((item) => item.id === form.programVersionId);
  const cloCodes = form.clos.map((row) => row.code.trim()).filter(Boolean);
  const cloDomain = (code) => form.clos.find((row) => row.code.trim() === code)?.domain || "cognitive";
  const useDeepLearningTemplate = () => {
    const deepLearning = data.courses.find((item) => /deep\s*learning/i.test(`${item.code} ${item.title}`));
    const matchingVersions = published.filter((item) => !deepLearning || data.programs.find((program) => program.id === item.program_id)?.department_id === deepLearning.department_id);
    const programVersion = matchingVersions.find((item) => ["PLO1", "PLO2", "PLO3", "PLO5"].every((code) => item.plos?.some((plo) => plo.code === code)));
    if (!deepLearning) throw new Error("Create the Deep Learning course in Academic setup before applying this template.");
    if (!programVersion) throw new Error("Publish a program version for the Deep Learning department containing PLO1, PLO2, PLO3, and PLO5 before applying this template.");
    setForm((current) => ({
      ...current, courseId: deepLearning.id, programVersionId: programVersion.id,
      source: DEEP_LEARNING_TEMPLATE.source, outline: DEEP_LEARNING_TEMPLATE.outline,
      clos: rowsFromLines(DEEP_LEARNING_TEMPLATE.clos, ["code", "description", "domain", "taxonomyLevel", "ploCode", "strength"]).map(cloRowFromTemplate),
      weeklyPlan: rowsFromLines(DEEP_LEARNING_TEMPLATE.weeklyPlan, ["week", "topic"]),
      assessmentBlueprint: rowsFromLines(DEEP_LEARNING_TEMPLATE.assessmentBlueprint, ["code", "assessmentType", "clo", "maximum", "taxonomyLevel", "weight"]),
    }));
  };
  return <form className="space-y-md" onSubmit={(event) => { event.preventDefault(); execute(async () => {
    await api.createCourseSpecification({ courseId: form.courseId, programVersionId: form.programVersionId, source: form.source, specification: courseSpecificationPayload(form) }); await reload();
  }, "Course specification saved as a draft."); }}>
    <div className="flex flex-col items-start justify-between gap-md rounded-lg border border-status-info-border bg-status-info-bg p-md sm:flex-row sm:items-center"><div><strong className="text-body-sm">HEC-aligned Deep Learning example</strong><p className="mt-xs text-caption text-on-surface-muted">Fills four CLOs, a 16-week plan, and a 100% assessment blueprint. Review it before saving; institutional approval remains required.</p></div><button type="button" className="btn-secondary min-h-[44px] shrink-0 rounded-lg px-md" onClick={() => execute(useDeepLearningTemplate, "Deep Learning OBE template loaded for review.")}>Use Deep Learning template</button></div>
    <div className="grid gap-md md:grid-cols-2"><Select label="Course" required value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}><option value="">Select course</option>{data.courses.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</Select><Select label="Published program version" required value={form.programVersionId} onChange={(e) => setForm({ ...form, programVersionId: e.target.value })}><option value="">Select program version</option>{published.map((item) => <option key={item.id} value={item.id}>{item.program_code} · version {item.version}</option>)}</Select></div>
    <Field label="Approved source" required value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="e.g. Curriculum Committee CC-2026-12" hint="Add the document or meeting reference that authorized this specification." /><Area label="Course outline" required value={form.outline} onChange={(e) => setForm({ ...form, outline: e.target.value })} placeholder="Describe the course scope, major topics, and delivery intent…" hint="Use a concise approved summary; detailed weekly topics belong below." />
    <RowEditor label="CLOs" rows={form.clos} onChange={set("clos")} newRow={blankRow.clo} addLabel="Add CLO"
      hint={version ? "Tick the PLOs each CLO supports and choose the strength (1 low – 3 high). Knowledge profile (WK) is optional; PEC programs use it for coverage." : "Choose the program version first to list its PLOs."}
      columns={[
        { key: "code", label: "Code", placeholder: "CLO1" },
        { key: "description", label: "Description", placeholder: "Analyze algorithms" },
        { key: "domain", label: "Domain", type: "select", options: options(OBE_DOMAINS) },
        { key: "taxonomyLevel", label: "Level", type: "select", options: (row) => options(levelsFor(row.domain)) },
        { key: "plos", label: "PLOs and strength", type: "weighted", empty: "Choose the program version first.", options: (version?.plos || []).map((plo) => ({ value: plo.code, label: plo.code })),
          weights: [{ value: "1", label: "1 low" }, { value: "2", label: "2 medium" }, { value: "3", label: "3 high" }] },
        { key: "knowledgeProfile", label: "Knowledge profile", type: "checks", options: options(KNOWLEDGE_PROFILE) },
      ]} />
    <RowEditor label="Weekly teaching plan" rows={form.weeklyPlan} onChange={set("weeklyPlan")} newRow={(current) => blankRow.week(current.length + 1)} addLabel="Add week"
      columns={[
        { key: "week", label: "Week", type: "number", min: 1, max: 100 },
        { key: "topic", label: "Topic", placeholder: "Introduction and complexity" },
      ]} />
    <RowEditor label="Assessment blueprint" rows={form.assessmentBlueprint} onChange={set("assessmentBlueprint")} newRow={blankRow.blueprint} addLabel="Add assessment item"
      hint="An item's level must be in its CLO's domain and not below the CLO's level. Tick WP attributes only for a complex engineering problem: WP1 plus at least one of WP2–WP7."
      columns={[
        { key: "code", label: "Code", placeholder: "Q1" },
        { key: "assessmentType", label: "Type", placeholder: "quiz" },
        { key: "clo", label: "CLO", type: "select", placeholder: "Choose CLO", options: options(cloCodes) },
        { key: "maximum", label: "Max marks", type: "number", min: 0.5, step: 0.5, placeholder: "10" },
        { key: "taxonomyLevel", label: "Level", type: "select", placeholder: "Not set", options: (row) => options(levelsFor(cloDomain(row.clo))) },
        { key: "weight", label: "Weight", type: "number", min: 0, step: 0.01, placeholder: "0.10" },
        { key: "wp", label: "Complex problem (WP)", type: "checks", options: options(PROBLEM_ATTRIBUTES) },
        { key: "ea", label: "Complex activity (EA)", type: "checks", options: options(ACTIVITY_ATTRIBUTES) },
      ]} />
    <button className={buttonClass}>Save course specification draft</button>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th scope="col">Course</th><th scope="col">Version</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>{data.courseSpecifications.map((item) => <tr key={item.id}><th scope="col">{item.course_code} · {item.course_title}</th><td>{item.version}</td><td>{item.state}</td><td>{item.state === "draft" ? <button type="button" className={buttonClass} onClick={() => execute(async () => { await api.approveCourseSpecification(item.id, "Department academic review completed."); await reload(); }, "Course specification approved.")}>Approve</button> : "Immutable"}</td></tr>)}</tbody></table></div>
  </form>;
}

function AccreditationReferenceForm({ data, execute, reload }) {
  const [form, setForm] = useSessionForm("irid.obe.accreditation-reference.draft", { authority: "HEC", documentCode: "", title: "", versionLabel: "", sourceReference: "", approvedExcerpt: "", effectiveFrom: "", contentHash: "" });
  return <div className="space-y-md"><form className="space-y-md" onSubmit={(event) => { event.preventDefault(); execute(async () => { await api.createAccreditationReference(form); setForm({ ...form, documentCode: "", title: "", versionLabel: "", sourceReference: "", approvedExcerpt: "", contentHash: "" }); await reload(); }, "Accreditation reference saved as a draft."); }}>
    <p className="text-body-sm text-on-surface-muted">Record only a controlled reference and the excerpt approved for analysis. Source documents are not uploaded to this service.</p>
    <div className="grid gap-md md:grid-cols-2"><Select label="Authority" value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })}><option value="HEC">HEC</option><option value="PEC">PEC</option><option value="institution">Institution</option><option value="other">Other controlled authority</option></Select><Field label="Document code" required value={form.documentCode} onChange={(e) => setForm({ ...form, documentCode: e.target.value })} /><Field label="Reference title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /><Field label="Version label" required value={form.versionLabel} onChange={(e) => setForm({ ...form, versionLabel: e.target.value })} /><Field label="Effective from (optional)" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /><Field label="Controlled source reference" required value={form.sourceReference} onChange={(e) => setForm({ ...form, sourceReference: e.target.value })} /><Field label="SHA-256 hash (optional)" pattern="[a-fA-F0-9]{64}" value={form.contentHash} onChange={(e) => setForm({ ...form, contentHash: e.target.value })} /></div>
    <Area label="Approved excerpt" required value={form.approvedExcerpt} onChange={(e) => setForm({ ...form, approvedExcerpt: e.target.value })} hint="Paste only wording your institution is authorized to use for this review." />
    <button className={buttonClass}>Save reference draft</button>
  </form><div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th scope="col">Authority and document</th><th scope="col">Version</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>{(data.accreditationReferences || []).map((item) => <tr key={item.id}><th scope="col">{item.authority} · {item.document_code} · {item.title}</th><td>{item.version_label}</td><td>{item.state}</td><td>{item.state === "draft" ? <button type="button" className={buttonClass} onClick={() => execute(async () => { await api.approveAccreditationReference(item.id, "Source and approved excerpt verified for institutional agent use."); await reload(); }, "Accreditation reference approved.")}>Approve</button> : "Immutable"}</td></tr>)}</tbody></table>{!(data.accreditationReferences || []).length && <p role="status" className="py-md text-on-surface-muted">No governed accreditation references are recorded.</p>}</div></div>;
}

function LongitudinalAnalysis({ data, execute }) {
  const [programId, setProgramId] = useState("");
  const [target, setTarget] = useState(60);
  const [analysis, setAnalysis] = useState(null);
  return <div className="space-y-md"><div className="grid gap-md sm:grid-cols-[1fr_180px_auto]"><Select label="Program" value={programId} onChange={(event) => { setProgramId(event.target.value); setAnalysis(null); }}><option value="">Select program</option>{data.programs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select><Field label="Cohort target (%)" type="number" min="0" max="100" value={target} onChange={(event) => setTarget(Number(event.target.value))} /><button type="button" className={`${buttonClass} self-end`} disabled={!programId} onClick={() => execute(async () => setAnalysis(await api.longitudinalAttainment(programId, target)), "Longitudinal analysis refreshed.")}>Analyze approved history</button></div>
    {analysis && <div className="overflow-x-auto"><p className="mb-sm text-body-sm text-on-surface-muted">{analysis.note}</p><table className="w-full text-left"><thead><tr><th scope="col">Outcome</th><th scope="col">Observations</th><th scope="col">Latest</th><th scope="col">Change</th><th scope="col">Recurring gap</th></tr></thead><tbody>{analysis.outcomes.map((item) => <tr key={item.outcomeCode}><th scope="col">{item.outcomeCode}</th><td>{item.observations}</td><td>{item.latestPercentage.toFixed(2)}%</td><td>{item.changePercentagePoints >= 0 ? "+" : ""}{item.changePercentagePoints.toFixed(2)} pp</td><td>{item.recurringGap ? `Yes · ${item.longestGapRun} consecutive` : "No"}</td></tr>)}</tbody></table>{!analysis.outcomes.length && <p role="status" className="py-md">No approved historical attainment is available for this program.</p>}</div>}
  </div>;
}

function AgentEvaluationRegister({ data, execute, reload }) {
  const [form, setForm] = useState({ name: "", workflowId: "", maxFindings: 10 });
  const cases = data.evaluationCases || [], runs = data.evaluationRuns || [];
  return <div className="space-y-md"><form className="grid gap-md md:grid-cols-3" onSubmit={(event) => { event.preventDefault(); execute(async () => { await api.createAgentEvaluationCase({ name: form.name, workflowId: form.workflowId, expectations: { verificationPassed: true, maxFindings: Number(form.maxFindings), requiredAgents: ["evidence", "quality_assurance", "continuous_improvement"], requiredEvidenceIds: [] } }); setForm({ ...form, name: "" }); await reload(); }, "Model evaluation case saved for independent approval."); }}><Field label="Case name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Approved complete-course baseline" /><Select label="Sanitized source workflow" required value={form.workflowId} onChange={(event) => setForm({ ...form, workflowId: event.target.value })}><option value="">Select completed workflow</option>{(data.evaluationSources || []).map((item) => <option key={item.id} value={item.id}>{item.course_code} · revision {item.source_revision} · {item.workflow_type.replaceAll("_", " ")}</option>)}</Select><Field label="Maximum acceptable findings" type="number" min="0" max="100" required value={form.maxFindings} onChange={(event) => setForm({ ...form, maxFindings: event.target.value })} /><button className={buttonClass}>Create evaluation draft</button></form>
    <p className="text-body-sm text-on-surface-muted">Cases copy the already-minimized aggregate snapshot. A different institution administrator must approve a case before it can call the configured production model.</p>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th scope="col">Case</th><th scope="col">State</th><th scope="col">Latest result</th><th scope="col">Action</th></tr></thead><tbody>{cases.map((item) => { const latest=runs.find((run)=>run.case_id===item.id);return <tr key={item.id}><th scope="col">{item.name}</th><td>{item.state}</td><td>{latest ? `${latest.passed ? "Passed" : "Failed"} · ${latest.model_provider} ${latest.model_name || ""}` : "Not run"}</td><td className="flex flex-wrap gap-xs">{item.state==="draft"&&<button type="button" className={buttonClass} onClick={()=>execute(async()=>{await api.approveAgentEvaluationCase(item.id,"Institution-reviewed expectations and aggregate evidence verified.");await reload();},"Evaluation case approved.")}>Approve</button>}{item.state==="approved"&&<button type="button" className={buttonClass} onClick={()=>execute(async()=>{await api.runAgentEvaluationCase(item.id);await reload();},"Evaluation completed and versioned result recorded.")}>Run configured model</button>}</td></tr>;})}</tbody></table>{!cases.length&&<p role="status" className="py-md">No institution-reviewed model evaluation cases yet.</p>}</div>
  </div>;
}

export default function ObeGovernance({ execute }) {
  const [data, setData] = useState(null);
  const reload = async () => setData(await api.obeGovernance());
  useEffect(() => { execute(reload); }, []);
  if (!data) return <p role="status">Loading OBE governance…</p>;
  const administrator = ["owner", "org_admin", "department_admin"].includes(data.role);
  const institutionAdministrator = ["owner", "org_admin"].includes(data.role);
  const publishedPrograms = data.programVersions.filter((item) => item.state === "published").length;
  const approvedSpecifications = data.courseSpecifications.filter((item) => item.state === "approved").length;
  return <section className="overflow-hidden rounded-xl border border-border-subtle bg-surface-base" aria-labelledby="obe-governance-heading">
    <header className="border-b border-border-subtle bg-surface-elevated p-lg">
      <div className="flex flex-col justify-between gap-lg lg:flex-row lg:items-end"><div className="space-y-xs"><p className="text-label-sm font-semibold uppercase tracking-[0.14em] text-primary">Institutional OBE control centre</p><h2 id="obe-governance-heading" className="text-headline-lg">Program and curriculum governance</h2><p className="max-w-3xl text-body-sm text-on-surface-muted">Build the approved chain from program outcomes to course delivery. Published records remain controlled, traceable, and reusable by teaching teams.</p></div><div className="grid grid-cols-3 gap-sm" aria-label="Governance summary"><div className="rounded-lg bg-surface-base px-md py-sm text-center"><strong className="block text-headline-md">{data.programs.length}</strong><span className="text-caption text-on-surface-muted">Programs</span></div><div className="rounded-lg bg-status-success-bg px-md py-sm text-center"><strong className="block text-headline-md text-status-success">{publishedPrograms}</strong><span className="text-caption text-on-surface-muted">Published</span></div><div className="rounded-lg bg-primary-soft px-md py-sm text-center"><strong className="block text-headline-md text-primary">{approvedSpecifications}</strong><span className="text-caption text-on-surface-muted">Specifications</span></div></div></div>
    </header>
    <div className="space-y-md p-md sm:p-lg">
    {administrator && <div className="space-y-md">
      <WorkflowSection number="1" title="Create a program" description="Register the academic award and owning department." icon={GraduationCap}><ProgramForm data={data} execute={execute} reload={reload} /></WorkflowSection>
      <WorkflowSection number="2" title="Define outcomes and curriculum" description="Create a versioned PEO, PLO, and course structure record." icon={Layers3}><ProgramVersionForm data={data} execute={execute} reload={reload} /></WorkflowSection>
      <WorkflowSection number="3" title="Review and publish" description="Authorize a governed version for institutional use." icon={CheckCircle2} open><GovernanceRegister data={data} execute={execute} reload={reload} /></WorkflowSection>
      <WorkflowSection number="4" title="Approve course specifications" description="Connect CLOs, assessments, and the weekly teaching plan." icon={FileCheck2}><CourseSpecificationForm data={data} execute={execute} reload={reload} /></WorkflowSection>
      {institutionAdministrator && <WorkflowSection number="5" title="Govern accreditation references" description="Approve versioned HEC, PEC, or institutional evidence for agent reviews." icon={BookOpenCheck}><AccreditationReferenceForm data={data} execute={execute} reload={reload} /></WorkflowSection>}
      <WorkflowSection number="6" title="Review longitudinal attainment" description="Find recurring PLO gaps across approved semesters and courses." icon={Layers3}><LongitudinalAnalysis data={data} execute={execute} /></WorkflowSection>
      {institutionAdministrator && <WorkflowSection number="7" title="Evaluate the configured agent model" description="Approve aggregate test cases and record versioned pass/fail evidence." icon={CheckCircle2}><AgentEvaluationRegister data={data} execute={execute} reload={reload} /></WorkflowSection>}
      <WorkflowSection number="8" title="Program attainment and accreditation reports" description="Per-student PLO results, curriculum coverage, PEO evidence and the SAR data package." icon={GraduationCap}><ProgramReports data={data} execute={execute} /></WorkflowSection>
      <WorkflowSection number="9" title="Program surveys and committee meetings" description="Graduating, alumni and employer surveys; advisory board and committee decisions." icon={BookOpenCheck}><ProgramQualityRecords data={data} execute={execute} /></WorkflowSection>
    </div>}
    {!administrator && <div className="flex items-start gap-md rounded-lg border border-status-info-border bg-status-info-bg p-md"><BookOpenCheck className="mt-xs h-5 w-5 shrink-0 text-status-info" aria-hidden="true" /><p role="status" className="text-body-sm">Your approved program records are read-only. Select a course offering below to prepare teaching evidence.</p></div>}
    </div>
  </section>;
}
