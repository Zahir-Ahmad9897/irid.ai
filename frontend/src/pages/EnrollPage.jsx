import React, { useEffect, useState } from 'react';
import { Loader2, UserPlus } from 'lucide-react';
import StatusBanner from '../components/StatusBanner.jsx';
import { enrollIdentity } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';

const empty = { name: '', identifier: '', specialization: '', email: '', password: '', semesterId: '', batchNumber: '', courseOfferingIds: [] };

function Field({ id, label, ...props }) {
  return <div className="space-y-xs"><label htmlFor={id} className="block text-label-md uppercase tracking-wider text-on-surface-muted">{label}</label><input id={id} className="input-flat w-full rounded-lg px-md py-sm text-body-md" {...props} /></div>;
}

export default function EnrollPage() {
  const { role } = useAuth();
  const [type, setType] = useState('student'); const [form, setForm] = useState(empty);
  const [files, setFiles] = useState([]); const [previewUrls, setPreviewUrls] = useState([]); const [departmentId, setDepartmentId] = useState('');
  const [departments, setDepartments] = useState([]); const [semesters, setSemesters] = useState([]); const [offerings, setOfferings] = useState([]);
  const [pendingPersonId, setPendingPersonId] = useState(null); const [loading, setLoading] = useState(false); const [authorized, setAuthorized] = useState(false); const [banner, setBanner] = useState(null);
  const change = (key) => (event) => setForm((old) => ({ ...old, [key]: event.target.value }));
  useEffect(() => { managementApi.academicCatalog().then((data) => { setDepartments(data.departments || []); setSemesters(data.semesters || []); setOfferings((data.timetable || []).filter((item, index, list) => list.findIndex((other) => other.offeringId === item.offeringId) === index)); }).catch((error) => setBanner({ type: 'error', message: error.message })); }, []);
  useEffect(() => () => { previewUrls.forEach((url) => URL.revokeObjectURL(url)); }, [previewUrls]);
  const selectFiles = (selected) => { const accepted = Array.from(selected || []).filter((item) => /^image\/(jpeg|png|webp)$/.test(item.type) && item.size <= 10 * 1024 * 1024).slice(0, 10); if (!accepted.length) return setBanner({ type: 'error', message: 'Choose 1–10 JPG, PNG, or WebP images under 10 MB each.' }); previewUrls.forEach((url) => URL.revokeObjectURL(url)); setFiles(accepted); setPreviewUrls(accepted.map((item) => URL.createObjectURL(item))); setBanner(null); };
  const clearFile = () => { previewUrls.forEach((url) => URL.revokeObjectURL(url)); setFiles([]); setPreviewUrls([]); };
  const selectedDepartment = role === 'department_admin' ? departments[0]?.id : departmentId;
  const availableSemesters = semesters.filter((item) => !selectedDepartment || item.departmentId === selectedDepartment);
  const availableOfferings = offerings.filter((item) => !form.semesterId || semesters.find((semester) => semester.id === form.semesterId)?.name === item.semester);
  const studentIncomplete = !form.identifier.trim() || !form.semesterId || !form.batchNumber.trim() || !form.courseOfferingIds.length;
  const teacherIncomplete = !form.identifier.trim() || !form.specialization.trim() || !form.email.trim() || form.password.length < 12;
  const incomplete = !authorized || !files.length || !form.name.trim() || (type === 'student' ? studentIncomplete : teacherIncomplete) || (role === 'org_admin' && !departmentId);

  const provisionTeacher = async (personId) => managementApi.createTeacher({ personId, name: form.name.trim(), specialization: form.specialization.trim(), email: form.email.trim(), password: form.password, departmentId: selectedDepartment });
  const submit = async (event) => {
    event.preventDefault(); if (incomplete) return setBanner({ type: 'error', message: type === 'student' ? 'Complete the student identity, semester, batch, class courses, and photo.' : 'Complete the teacher ID, specialization, login email, 12+ character password, and photo.' });
    setLoading(true); setBanner(null);
    try {
      let result;
      for (let index = 0; index < files.length; index += 1) result = await enrollIdentity(files[index], form.name.trim(), form.identifier.trim().toUpperCase(), { departmentId: selectedDepartment, personType: type === 'student' ? 'student' : 'faculty', semesterId: type === 'student' ? form.semesterId : undefined, batchNumber: type === 'student' ? form.batchNumber.trim() : undefined, courseOfferingIds: type === 'student' ? form.courseOfferingIds : [], idempotencyKey: `single-${form.identifier.trim().toUpperCase()}-${index}-${files[index].lastModified}` });
      if (type === 'faculty') {
        try { await provisionTeacher(result.person_id); setPendingPersonId(null); }
        catch (error) { setPendingPersonId(result.person_id); clearFile(); setBanner({ type: 'error', message: `The photo was enrolled, but the teacher login could not be linked: ${error.message}. Use Retry teacher login; do not enroll the photo again.` }); return; }
      }
      setBanner({ type: 'success', message: type === 'faculty' ? 'Teacher enrolled successfully and added to timetable selection.' : result.message }); clearFile(); setForm(empty); setAuthorized(false);
    } catch (error) { setBanner({ type: 'error', message: error.message || 'Enrollment failed.' }); } finally { setLoading(false); }
  };

  return <div className="max-w-4xl space-y-lg animate-slide-up"><header className="border-b border-border-subtle pb-md"><h1 className="text-display-lg tracking-tight">Face enrollment</h1><p className="mt-xs text-body-md text-on-surface-variant">Create a complete student or teacher identity from one guided workflow.</p></header>
    <div className="flat-card p-xs" role="tablist" aria-label="Enrollment type"><div className="grid grid-cols-2 gap-xs">{[['student', 'Student'], ['faculty', 'Teacher']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={type === id} onClick={() => { setType(id); setBanner(null); setPendingPersonId(null); }} className={`min-h-[48px] rounded-lg px-md text-body-sm font-semibold ${type === id ? 'bg-primary text-white' : 'hover:bg-primary-soft'}`}>{label}</button>)}</div></div>
    {banner && <StatusBanner type={banner.type} message={banner.message} onDismiss={() => setBanner(null)} />}
    {pendingPersonId && <button type="button" disabled={loading} onClick={async () => { setLoading(true); try { await provisionTeacher(pendingPersonId); setPendingPersonId(null); setBanner({ type: 'success', message: 'Teacher login linked. The teacher is now available in timetable setup.' }); setForm(empty); } catch (error) { setBanner({ type: 'error', message: error.message }); } finally { setLoading(false); } }} className="btn-secondary min-h-[44px] rounded-md px-md">Retry teacher login</button>}
    <div className="grid gap-lg md:grid-cols-2"><div className="flat-card h-fit bg-surface-base p-sm"><label className="flex min-h-[260px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border-subtle bg-surface-base p-lg text-center hover:bg-surface-hover"><input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { selectFiles(event.target.files); event.target.value = ''; }} />{previewUrls.length ? <div className="grid w-full grid-cols-3 gap-sm">{previewUrls.map((url, index) => <img key={url} src={url} alt={`Selected sample ${index + 1}`} className="aspect-square w-full rounded-lg object-cover" />)}</div> : <><p className="text-body-md font-semibold">Choose 1–10 face images</p><p className="mt-xs text-body-sm text-on-surface-muted">Use different angles and lighting for better generalization.</p></>}<span className="mt-md inline-flex min-h-[40px] items-center rounded-lg bg-primary px-md text-body-sm font-semibold text-white">{files.length ? 'Replace selected images' : 'Browse images'}</span></label>{files.length > 0 && <div className="flex items-center justify-between px-sm py-sm text-caption text-on-surface-muted"><span>{files.length}/10 sample images selected</span><button type="button" onClick={clearFile} className="text-status-error hover:underline">Clear</button></div>}</div>
      <form onSubmit={submit} className="flat-card h-fit space-y-md p-lg">
        <fieldset className="rounded-lg border border-border-subtle bg-surface-base p-md">
          <legend className="px-xs text-label-md uppercase tracking-wider text-on-surface-muted">Biometric authorization</legend>
          <label className="flex items-start gap-sm">
            <input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} className="mt-1 h-4 w-4" required />
            <span className="text-body-sm text-on-surface">I confirm that enrollment is authorized by the institution and that the person has received the applicable biometric privacy notice.</span>
          </label>
          <p className="mt-sm text-caption text-on-surface-muted">The uploaded image is processed transiently. A biometric template and necessary identity metadata are retained for authorized matching. If biometric enrollment is not appropriate, use the institution's approved manual identity or attendance process.</p>
        </fieldset>
        <Field id="identity-name" label={type === 'student' ? 'Student name' : 'Teacher name'} placeholder={type === 'student' ? 'e.g. Zahir Ahmad' : 'e.g. Dr. Zahir Ahmad'} value={form.name} onChange={change('name')} required />
        {role === 'org_admin' && <div className="space-y-xs"><label htmlFor="identity-department" className="block text-label-md uppercase tracking-wider text-on-surface-muted">Department</label><select id="identity-department" className="input-flat w-full rounded-lg px-md py-sm" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} required><option value="">Select department…</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select></div>}
        <Field id="identity-number" label={type === 'student' ? 'Registration number' : 'Teacher ID'} placeholder={type === 'student' ? 'e.g. 2026-SE-001' : 'e.g. SW-FAC-001'} value={form.identifier} onChange={(event) => setForm((old) => ({ ...old, identifier: event.target.value.toUpperCase() }))} maxLength="80" required />
        {type === 'student' ? <><div className="space-y-xs"><label htmlFor="student-semester" className="block text-label-md uppercase tracking-wider text-on-surface-muted">Semester</label><select id="student-semester" className="input-flat w-full rounded-lg px-md py-sm" value={form.semesterId} onChange={(event) => setForm((old) => ({ ...old, semesterId: event.target.value, courseOfferingIds: [] }))} required><option value="">Select semester…</option>{availableSemesters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div><Field id="batch-number" label="Batch number" value={form.batchNumber} onChange={change('batchNumber')} required /><fieldset className="space-y-xs"><legend className="text-label-md uppercase tracking-wider text-on-surface-muted">Class courses</legend><div className="max-h-40 overflow-y-auto rounded-lg border border-border-subtle p-sm">{availableOfferings.map((item) => <label key={item.offeringId} className="flex min-h-[40px] items-center gap-sm"><input type="checkbox" checked={form.courseOfferingIds.includes(item.offeringId)} onChange={(event) => setForm((old) => ({ ...old, courseOfferingIds: event.target.checked ? [...old.courseOfferingIds, item.offeringId] : old.courseOfferingIds.filter((id) => id !== item.offeringId) }))} /><span className="text-body-sm">{item.courseCode} — {item.courseTitle} · Teacher: {item.teacher}</span></label>)}</div></fieldset></> : <><Field id="teacher-specialization" label="Subject specialization" value={form.specialization} onChange={change('specialization')} placeholder="e.g. Software engineering" required /><Field id="teacher-email" label="Teacher login email" type="email" autoComplete="off" value={form.email} onChange={change('email')} required /><Field id="teacher-password" label="Initial password" type="password" autoComplete="new-password" minLength="12" value={form.password} onChange={change('password')} required /><p className="text-caption text-on-surface-muted">At least 12 characters. Share it securely with the teacher.</p></>}
        <button type="submit" disabled={loading || incomplete} className="btn-primary flex min-h-[44px] w-full items-center justify-center gap-sm rounded-lg px-md disabled:opacity-50">{loading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <UserPlus className="h-5 w-5" aria-hidden="true" />}{loading ? 'Registering…' : type === 'faculty' ? 'Enroll teacher and create login' : 'Enroll student'}</button>
      </form></div></div>;
}
