import React, { useEffect, useState } from 'react';
import { Loader2, UserPlus } from 'lucide-react';
import { enrollIdentity } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';
import WebcamCapture from '../components/WebcamCapture.jsx';
import CredentialPasswordField from '../components/CredentialPasswordField.jsx';
import { currentSemester, expectedCompletionYear } from '../lib/studentProgression.js';

const empty = { name: '', identifier: '', specialization: '', email: '', password: '', confirmPassword: '', batchNumber: '', enrollmentYear: '', intakeTerm: 'fall' };

function Field({ id, label, ...props }) {
  return <div className="space-y-xs"><label htmlFor={id} className="block text-label-md uppercase tracking-wider text-on-surface-muted">{label}</label><input id={id} className="input-flat w-full rounded-lg px-md py-sm text-body-md" {...props} /></div>;
}

export default function EnrollPage() {
  const { role } = useAuth();
  const [type, setType] = useState('student'); const [form, setForm] = useState(empty);
  const [files, setFiles] = useState([]); const [previewUrls, setPreviewUrls] = useState([]); const [departmentId, setDepartmentId] = useState('');
  const [departments, setDepartments] = useState([]);
  const [pendingPersonId, setPendingPersonId] = useState(null); const [pendingPersonType, setPendingPersonType] = useState(null); const [loading, setLoading] = useState(false); const [authorized, setAuthorized] = useState(false); const [banner, setBanner] = useState(null); const [formKey, setFormKey] = useState(0);
  useEffect(() => { if (!banner) return undefined; const timer = setTimeout(() => setBanner(null), banner.type === 'success' ? 3500 : 5000); return () => clearTimeout(timer); }, [banner]);
  const change = (key) => (event) => setForm((old) => ({ ...old, [key]: event.target.value }));
  useEffect(() => { managementApi.academicCatalog().then((data) => setDepartments(data.departments || [])).catch((error) => setBanner({ type: 'error', message: error.message })); }, []);
  useEffect(() => () => { previewUrls.forEach((url) => URL.revokeObjectURL(url)); }, [previewUrls]);
  const selectFiles = (selected) => { const accepted = Array.from(selected || []).filter((item) => /^image\/(jpeg|png|webp)$/.test(item.type) && item.size <= 10 * 1024 * 1024).slice(0, 10); if (!accepted.length) return setBanner({ type: 'error', message: 'Choose 1–10 JPG, PNG, or WebP images under 10 MB each.' }); previewUrls.forEach((url) => URL.revokeObjectURL(url)); setFiles(accepted); setPreviewUrls(accepted.map((item) => URL.createObjectURL(item))); setBanner(null); };
  const clearFile = () => { previewUrls.forEach((url) => URL.revokeObjectURL(url)); setFiles([]); setPreviewUrls([]); };
  const selectedDepartment = role === 'department_admin' ? departments[0]?.id : departmentId;
  const completionYear = expectedCompletionYear(form.enrollmentYear);
  const calculatedSemester = currentSemester(form.enrollmentYear, new Date(), form.intakeTerm);
  const loginIncomplete = !form.email.trim() || form.password.length < 12 || form.password !== form.confirmPassword;
  const studentIncomplete = !form.identifier.trim() || !form.batchNumber.trim() || !completionYear || loginIncomplete;
  const teacherIncomplete = !form.identifier.trim() || !form.specialization.trim() || loginIncomplete;
  const incomplete = !authorized || !files.length || !form.name.trim() || (type === 'student' ? studentIncomplete : teacherIncomplete) || (role === 'org_admin' && !departmentId);

  const provisionTeacher = async (personId) => managementApi.createTeacher({ personId, name: form.name.trim(), specialization: form.specialization.trim(), email: form.email.trim(), password: form.password, confirmPassword: form.confirmPassword, departmentId: selectedDepartment });
  const provisionStudent = async (personId) => managementApi.createStudent({ personId, name: form.name.trim(), email: form.email.trim(), password: form.password, confirmPassword: form.confirmPassword });
  const submit = async (event) => {
    event.preventDefault(); if (incomplete) return setBanner({ type: 'error', message: type === 'student' ? 'Complete the student identity, batch, enrollment year, login, and photo.' : 'Complete the teacher ID, specialization, login email, 12+ character password, and photo.' });
    setLoading(true); setBanner(null);
    try {
      let result;
      for (let index = 0; index < files.length; index += 1) result = await enrollIdentity(files[index], form.name.trim(), form.identifier.trim().toUpperCase(), { departmentId: selectedDepartment, personType: type === 'student' ? 'student' : 'faculty', batchNumber: type === 'student' ? form.batchNumber.trim() : undefined, enrollmentYear: type === 'student' ? Number(form.enrollmentYear) : undefined, intakeTerm: type === 'student' ? form.intakeTerm : undefined, idempotencyKey: `single-${form.identifier.trim().toUpperCase()}-${index}-${files[index].lastModified}` });
      try {
        if (type === 'faculty') await provisionTeacher(result.person_id); else await provisionStudent(result.person_id);
        setPendingPersonId(null); setPendingPersonType(null);
      } catch (error) { setPendingPersonId(result.person_id); setPendingPersonType(type); clearFile(); setBanner({ type: 'error', message: `The biometric enrollment completed, but the ${type === 'faculty' ? 'teacher' : 'student'} login could not be linked: ${error.message}. Use Retry login; do not enroll the photo again.` }); return; }
      setBanner({ type: 'success', message: type === 'faculty' ? 'Teacher enrolled successfully and added to timetable selection.' : 'Student enrolled and login created successfully.' }); clearFile(); setForm(empty); setAuthorized(false); setDepartmentId(''); setFormKey((key) => key + 1);
    } catch (error) { setBanner({ type: 'error', message: error.message || 'Enrollment failed.' }); } finally { setLoading(false); }
  };

  return <div className="max-w-6xl space-y-lg"><header className="border-b border-border-subtle pb-md"><h1 className="text-headline-lg">Face enrollment</h1><p className="mt-xs text-body-md text-on-surface-variant">Create a complete student or teacher identity from one guided workflow.</p></header>
    <div className="flat-card p-xs" role="tablist" aria-label="Enrollment type"><div className="grid grid-cols-2 gap-xs">{[['student', 'Student'], ['faculty', 'Teacher']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={type === id} onClick={() => { setType(id); setBanner(null); setPendingPersonId(null); }} className={`min-h-[48px] rounded-lg px-md text-body-sm font-semibold ${type === id ? 'bg-primary text-on-primary' : 'hover:bg-primary-soft'}`}>{label}</button>)}</div></div>
    {banner && <div role={banner.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`fixed bottom-lg right-lg z-50 flex max-w-sm items-start gap-sm rounded-lg px-md py-sm text-body-sm font-medium text-white shadow-level-2 ${banner.type === 'success' ? 'bg-green-600' : 'bg-red-600'}`}><span className="flex-1">{banner.message}</span><button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message" className="min-h-[24px] min-w-[24px] font-bold">×</button></div>}
    {pendingPersonId && <button type="button" disabled={loading} onClick={async () => { setLoading(true); try { if (pendingPersonType === 'faculty') await provisionTeacher(pendingPersonId); else await provisionStudent(pendingPersonId); setPendingPersonId(null); setPendingPersonType(null); setBanner({ type: 'success', message: `${pendingPersonType === 'faculty' ? 'Teacher' : 'Student'} login linked successfully.` }); setForm(empty); } catch (error) { setBanner({ type: 'error', message: error.message }); } finally { setLoading(false); } }} className="btn-secondary min-h-[44px] rounded-md px-md">Retry login</button>}
    <div className="space-y-lg"><div className="flat-card bg-surface-base p-sm"><label className="flex min-h-[220px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border-subtle bg-surface-base p-lg text-center hover:bg-surface-hover"><input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { selectFiles(event.target.files); event.target.value = ''; }} />{previewUrls.length ? <div className="grid w-full grid-cols-2 gap-sm sm:grid-cols-3 md:grid-cols-5">{previewUrls.map((url, index) => <img key={url} src={url} alt={`Selected sample ${index + 1}`} className="aspect-square w-full rounded-lg object-cover" />)}</div> : <><p className="text-body-md font-semibold">Choose 1–10 face images</p><p className="mt-xs text-body-sm text-on-surface-muted">Use different angles and lighting for better generalization.</p></>}<span className="mt-md inline-flex min-h-[40px] items-center rounded-lg bg-primary px-md text-body-sm font-semibold text-on-primary">{files.length ? 'Replace selected images' : 'Browse images'}</span></label>{files.length > 0 && <div className="flex items-center justify-between px-sm py-sm text-caption text-on-surface-muted"><span>{files.length}/10 sample images selected</span><button type="button" onClick={clearFile} className="text-status-error hover:underline">Clear</button></div>}<div className="px-sm pb-sm"><WebcamCapture key={formKey} multiple label="Capture samples with webcam" onCapture={(file) => { if (files.length >= 10) return setBanner({ type: 'error', message: 'Up to 10 sample images.' }); setFiles((current) => [...current, file].slice(0, 10)); setPreviewUrls((current) => [...current, URL.createObjectURL(file)].slice(0, 10)); setBanner(null); }} /></div></div>
      <form onSubmit={submit} className="flat-card grid gap-md p-lg md:grid-cols-2">
        <fieldset className="enroll-group md:col-span-2"><legend>Person details</legend><div className="grid gap-md md:grid-cols-2">
        <Field id="identity-name" label={type === 'student' ? 'Student name' : 'Teacher name'} placeholder={type === 'student' ? 'e.g. Zahir Ahmad' : 'e.g. Dr. Zahir Ahmad'} value={form.name} onChange={change('name')} required />
        {role === 'org_admin' && <div className="space-y-xs"><label htmlFor="identity-department" className="block text-label-md uppercase tracking-wider text-on-surface-muted">Department</label><select id="identity-department" className="input-flat w-full rounded-lg px-md py-sm" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} required><option value="">Select department…</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select></div>}
        <Field id="identity-number" label={type === 'student' ? 'Registration number' : 'Teacher ID'} placeholder={type === 'student' ? 'e.g. 2026-SE-001' : 'e.g. SW-FAC-001'} value={form.identifier} onChange={(event) => setForm((old) => ({ ...old, identifier: event.target.value.toUpperCase() }))} maxLength="80" required />
        {type === 'student' ? <><Field id="batch-number" label="Batch / cohort identifier" value={form.batchNumber} onChange={change('batchNumber')} placeholder="e.g. 6" required /><Field id="enrollment-year" label="Year of enrollment" type="number" min="2000" max="2100" value={form.enrollmentYear} onChange={change('enrollmentYear')} placeholder="e.g. 2023" required /><div className="space-y-xs"><label htmlFor="intake-term" className="block text-label-md uppercase tracking-wider text-on-surface-muted">Intake term</label><select id="intake-term" className="input-flat min-h-[44px] w-full rounded-lg px-md" value={form.intakeTerm} onChange={change('intakeTerm')}><option value="fall">Fall</option><option value="spring">Spring</option></select></div><Field id="completion-year" label="Expected completion" value={completionYear ? `${form.intakeTerm === 'spring' ? 'Spring' : 'Fall'} ${completionYear}` : ''} readOnly aria-describedby="cohort-help" /><p id="cohort-help" className="text-caption text-on-surface-muted">Batch remains constant. Current semester: {calculatedSemester ? `Semester ${calculatedSemester}` : 'outside the active 8-semester degree period'}. Semester progresses automatically from enrollment year and intake term.</p></> : <Field id="teacher-specialization" label="Subject specialization" value={form.specialization} onChange={change('specialization')} placeholder="e.g. Software engineering" required />}
        </div></fieldset>
        <fieldset className="enroll-group md:col-span-2"><legend>Login account</legend><div className="grid gap-md md:grid-cols-2">
        <Field id="login-email" label={`${type === 'student' ? 'Student' : 'Teacher'} login email`} type="email" autoComplete="off" value={form.email} onChange={change('email')} required />
        <CredentialPasswordField id="login-password" label="Initial password (12+ characters)" minLength={12} value={form.password} onChange={change('password')} />
        <CredentialPasswordField id="confirm-password" name="confirmPassword" label="Confirm password" minLength={12} value={form.confirmPassword} onChange={change('confirmPassword')} invalid={!!form.confirmPassword && form.password !== form.confirmPassword} />
        {form.confirmPassword && form.password !== form.confirmPassword && <p role="alert" className="text-caption text-status-error">Passwords do not match.</p>}
        <p className="text-caption text-on-surface-muted">Use the eye button to verify the password while entering it. The password cannot be viewed after account creation.</p>
        </div></fieldset>
        <fieldset className="rounded-lg border border-border-subtle bg-surface-base p-md md:col-span-2">
          <legend className="px-xs text-label-md uppercase tracking-wider text-on-surface-muted">Biometric authorization</legend>
          <label className="flex items-start gap-sm">
            <input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} className="mt-1 h-4 w-4" required />
            <span className="text-body-sm text-on-surface">I confirm that enrollment is authorized by the institution and that the person has received the applicable biometric privacy notice.</span>
          </label>
          <p className="mt-sm text-caption text-on-surface-muted">The uploaded image is processed transiently. A biometric template and necessary identity metadata are retained for authorized matching. If biometric enrollment is not appropriate, use the institution's approved manual identity or attendance process.</p>
        </fieldset>
        {!loading && incomplete && <p id="enroll-missing" className="text-caption text-on-surface-muted md:col-span-2">Still needed: {[!files.length && "a photo", !form.name.trim() && "name", !form.identifier.trim() && (type === "student" ? "registration number" : "teacher ID"), type === "student" && !form.batchNumber.trim() && "batch", type === "student" && !completionYear && "enrollment year", type === "faculty" && !form.specialization.trim() && "specialization", role === "org_admin" && !departmentId && "department", loginIncomplete && "login email and matching 12+ character password", !authorized && "authorization confirmation"].filter(Boolean).join(", ")}.</p>}
        <button type="submit" aria-describedby={incomplete ? "enroll-missing" : undefined} disabled={loading || incomplete} className="btn-primary flex min-h-[44px] w-full items-center justify-center gap-sm rounded-lg px-md disabled:opacity-50 md:col-span-2">{loading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <UserPlus className="h-5 w-5" aria-hidden="true" />}{loading ? 'Registering…' : type === 'faculty' ? 'Enroll teacher and create login' : 'Enroll student'}</button>
      </form></div></div>;
}
