import React, { useEffect, useState } from "react";
import { academicApi as api } from "../../academic-api.js";

const inputClass = "input-flat min-h-[44px] w-full rounded-md px-sm";
const buttonClass = "btn-primary min-h-[44px] rounded-md px-md disabled:opacity-50";
const parseRows = (text, columns, label) => text.trim().split(/\r?\n/).filter(Boolean).map((line, index) => {
  const values = line.split("|").map((value) => value.trim());
  if (values.length !== columns.length || values.some((value) => !value)) throw new Error(`${label} line ${index + 1} needs: ${columns.join(" | ")}.`);
  return Object.fromEntries(columns.map((column, offset) => [column, values[offset]]));
});

function Field({ label, hint, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-medium">{label}</span><input className={inputClass} {...props} />{hint && <span className="block text-on-surface-muted">{hint}</span>}</label>;
}
function Area({ label, hint, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-medium">{label}</span><textarea className={`${inputClass} py-sm`} rows={4} {...props} />{hint && <span className="block text-on-surface-muted">{hint}</span>}</label>;
}
function Select({ label, children, ...props }) {
  return <label className="block space-y-xs text-body-sm"><span className="font-medium">{label}</span><select className={inputClass} {...props}>{children}</select></label>;
}

function ProgramForm({ data, execute, reload }) {
  const [form, setForm] = useState({ departmentId: "", code: "", name: "", awardLevel: "Bachelor of Science" });
  return <form className="grid gap-md md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); execute(async () => { await api.createProgram(form); setForm({ ...form, code: "", name: "" }); await reload(); }, "Program created as a governed record."); }}>
    <Select label="Department" required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}><option value="">Select department</option>{data.departments.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select>
    <Field label="Program code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="BSSE" />
    <Field label="Program name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Software Engineering" />
    <Field label="Award level" required value={form.awardLevel} onChange={(e) => setForm({ ...form, awardLevel: e.target.value })} />
    <button className={buttonClass}>Create program</button>
  </form>;
}

function ProgramVersionForm({ data, execute, reload }) {
  const [form, setForm] = useState({ programId: "", effectiveFrom: "", source: "", peos: "", plos: "", curriculum: "" });
  const submit = (event) => { event.preventDefault(); execute(async () => {
    const peos = parseRows(form.peos, ["code", "description"], "PEO");
    const plos = parseRows(form.plos, ["code", "description", "domain"], "PLO");
    const curriculum = parseRows(form.curriculum, ["courseCode", "creditHours"], "Curriculum").map((row) => ({ ...row, creditHours: Number(row.creditHours) }));
    await api.createProgramVersion(form.programId, { effectiveFrom: form.effectiveFrom, source: form.source, peos, plos, curriculum }); await reload();
  }, "Program version saved as a draft."); };
  return <form className="space-y-md" onSubmit={submit}>
    <div className="grid gap-md md:grid-cols-2"><Select label="Program" required value={form.programId} onChange={(e) => setForm({ ...form, programId: e.target.value })}><option value="">Select program</option>{data.programs.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</Select><Field label="Effective from" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></div>
    <Field label="Approved source" required value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} hint="Reference the approved board, committee minutes, or curriculum document." />
    <div className="grid gap-md lg:grid-cols-3"><Area label="PEOs" value={form.peos} onChange={(e) => setForm({ ...form, peos: e.target.value })} placeholder="PEO1 | Professional practice" hint="One per line: code | description" /><Area label="PLOs" value={form.plos} onChange={(e) => setForm({ ...form, plos: e.target.value })} placeholder="PLO1 | Engineering knowledge | cognitive" hint="Domain: cognitive, psychomotor, or affective" /><Area label="Curriculum" value={form.curriculum} onChange={(e) => setForm({ ...form, curriculum: e.target.value })} placeholder="SE312 | 3" hint="One per line: course code | credit hours" /></div>
    <button className={buttonClass}>Save draft version</button>
  </form>;
}

function GovernanceRegister({ data, execute, reload }) {
  return <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th scope="col">Governed record</th><th scope="col">Version</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>{data.programVersions.map((item) => <tr key={item.id}><th scope="row">{item.program_code} · {item.program_name}</th><td>{item.version}</td><td>{item.state}</td><td>{item.state === "draft" ? <button className={buttonClass} onClick={() => execute(async () => { await api.publishProgramVersion(item.id, "Reviewed and authorized for institutional use."); await reload(); }, "Program version published.")}>Publish</button> : "Immutable"}</td></tr>)}</tbody></table>{!data.programVersions.length && <p role="status" className="py-md text-on-surface-muted">No program versions yet. Create a program, then add its first controlled version.</p>}</div>;
}

function CourseSpecificationForm({ data, execute, reload }) {
  const [form, setForm] = useState({ courseId: "", programVersionId: "", source: "", outline: "", clos: "", weeklyPlan: "", assessmentBlueprint: "" });
  const published = data.programVersions.filter((item) => item.state === "published");
  return <form className="space-y-md" onSubmit={(event) => { event.preventDefault(); execute(async () => {
    const clos = parseRows(form.clos, ["code", "description", "domain", "taxonomyLevel", "ploCode", "strength"], "CLO").map((row) => ({ code: row.code, description: row.description, domain: row.domain, taxonomyLevel: row.taxonomyLevel, mappings: [{ ploCode: row.ploCode, strength: Number(row.strength) }], teachingMethods: [] }));
    const weeklyPlan = form.weeklyPlan.trim() ? parseRows(form.weeklyPlan, ["week", "topic"], "Weekly plan").map((row) => ({ week: Number(row.week), topic: row.topic })) : [];
    const assessmentBlueprint = form.assessmentBlueprint.trim() ? parseRows(form.assessmentBlueprint, ["code", "assessmentType", "clo", "maximum", "taxonomyLevel", "weight"], "Assessment blueprint").map((row) => ({ ...row, maximum: Number(row.maximum), weight: Number(row.weight) })) : [];
    await api.createCourseSpecification({ courseId: form.courseId, programVersionId: form.programVersionId, source: form.source, specification: { outline: form.outline, clos, weeklyPlan, assessmentBlueprint } }); await reload();
  }, "Course specification saved as a draft."); }}>
    <div className="grid gap-md md:grid-cols-2"><Select label="Course" required value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}><option value="">Select course</option>{data.courses.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}</Select><Select label="Published program version" required value={form.programVersionId} onChange={(e) => setForm({ ...form, programVersionId: e.target.value })}><option value="">Select program version</option>{published.map((item) => <option key={item.id} value={item.id}>{item.program_code} · version {item.version}</option>)}</Select></div>
    <Field label="Approved source" required value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} /><Area label="Course outline" required value={form.outline} onChange={(e) => setForm({ ...form, outline: e.target.value })} />
    <Area label="CLO definitions and mappings" value={form.clos} onChange={(e) => setForm({ ...form, clos: e.target.value })} placeholder="CLO1 | Analyze algorithms | cognitive | C4 | PLO2 | 3" hint="code | description | domain | taxonomy level | PLO code | mapping strength (1–3)" />
    <div className="grid gap-md lg:grid-cols-2"><Area label="Weekly teaching plan" value={form.weeklyPlan} onChange={(e) => setForm({ ...form, weeklyPlan: e.target.value })} placeholder="1 | Introduction and complexity" hint="week | topic" /><Area label="Assessment blueprint" value={form.assessmentBlueprint} onChange={(e) => setForm({ ...form, assessmentBlueprint: e.target.value })} placeholder="Q1 | quiz | CLO1 | 10 | C3 | 0.10" hint="code | type | CLO | maximum | taxonomy | weight" /></div>
    <button className={buttonClass}>Save course specification draft</button>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Course</th><th>Version</th><th>State</th><th>Action</th></tr></thead><tbody>{data.courseSpecifications.map((item) => <tr key={item.id}><th>{item.course_code} · {item.course_title}</th><td>{item.version}</td><td>{item.state}</td><td>{item.state === "draft" ? <button type="button" className={buttonClass} onClick={() => execute(async () => { await api.approveCourseSpecification(item.id, "Department academic review completed."); await reload(); }, "Course specification approved.")}>Approve</button> : "Immutable"}</td></tr>)}</tbody></table></div>
  </form>;
}

export default function ObeGovernance({ execute }) {
  const [data, setData] = useState(null);
  const reload = async () => setData(await api.obeGovernance());
  useEffect(() => { execute(reload); }, []);
  if (!data) return <p role="status">Loading OBE governance…</p>;
  const administrator = ["owner", "org_admin", "department_admin"].includes(data.role);
  return <section className="flat-card p-lg space-y-lg" aria-labelledby="obe-governance-heading">
    <header className="space-y-xs"><p className="text-label text-brand">Controlled records</p><h2 id="obe-governance-heading" className="text-headline-md">Program and curriculum governance</h2><p className="max-w-3xl text-body-sm text-on-surface-muted">PEOs, PLOs, curriculum mappings and approved course specifications are versioned here. Teachers use published records; they do not redefine institutional targets or program outcomes.</p></header>
    {!administrator ? <p role="status">Your approved program records are read-only. Select a course offering below to prepare teaching evidence.</p> : <div className="space-y-lg"><details><summary className="min-h-[44px] cursor-pointer font-semibold">1. Create a program</summary><div className="pt-md"><ProgramForm data={data} execute={execute} reload={reload} /></div></details><details><summary className="min-h-[44px] cursor-pointer font-semibold">2. Create a versioned PEO, PLO and curriculum record</summary><div className="pt-md"><ProgramVersionForm data={data} execute={execute} reload={reload} /></div></details><details open><summary className="min-h-[44px] cursor-pointer font-semibold">3. Review and publish program versions</summary><div className="pt-md"><GovernanceRegister data={data} execute={execute} reload={reload} /></div></details><details><summary className="min-h-[44px] cursor-pointer font-semibold">4. Define and approve course specifications</summary><div className="pt-md"><CourseSpecificationForm data={data} execute={execute} reload={reload} /></div></details></div>}
  </section>;
}
