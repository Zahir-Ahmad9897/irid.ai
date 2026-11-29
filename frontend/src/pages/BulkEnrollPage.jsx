import React, { useCallback, useEffect, useRef, useState } from 'react';
import WebcamCapture from '../components/WebcamCapture.jsx';
import { UploadCloud, CheckCircle2, XCircle, Loader2, Layers, X, Pencil } from 'lucide-react';
import { enrollIdentityWithProgress } from '../api.js';
import { Modal, useToast } from '../components/ui.jsx';
import { candidateKey, missingBulkFields, duplicateRegistrationNumbers, identityFromFilename, semestersForDepartment, validBulkCandidate } from '../lib/bulkEnrollment.js';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';
import CredentialPasswordField from '../components/CredentialPasswordField.jsx';
import CourseOfferingSelector from './CourseOfferingSelector.jsx';

let idSeq = 0;
const inputClass = 'input-flat mt-xs min-h-[44px] w-full rounded-md px-sm';
function SelectField({ label, children, ...props }) { return <label className="block text-body-sm"><span className="font-semibold">{label}</span><select className={inputClass} {...props}>{children}</select></label>; }
function TextField({ label, ...props }) { return <label className="block text-body-sm"><span className="font-semibold">{label}</span><input className={inputClass} {...props} /></label>; }

function CandidateEditor({ draft, setDraft, departments, semesters, offerings, onPicturesChange, onSave, onClose }) {
  const pictureInputRef = useRef(null);
  if (!draft) return null;
  const choices = semestersForDepartment(semesters, draft.departmentId);
  const changeDepartment = (departmentId) => setDraft({ ...draft, departmentId, semesterId: semestersForDepartment(semesters, departmentId).some((item) => item.id === draft.semesterId) ? draft.semesterId : '', courseOfferingIds: [] });
  return <Modal open onClose={onClose} title={`Edit ${draft.personType === 'faculty' ? 'faculty' : 'student'} details`} footer={<><button type="button" className="btn-secondary min-h-[44px] px-md rounded-md" onClick={onClose}>Cancel</button><button type="button" className="btn-primary min-h-[44px] px-md rounded-md" disabled={!validBulkCandidate(draft)} onClick={onSave}>Save details</button></>}>
    <div className="grid gap-md sm:grid-cols-[120px_1fr]">
      <div className="space-y-sm"><img src={draft.previewUrl} alt="Selected passport-size candidate preview" className="h-40 w-28 rounded-md border border-border-subtle object-cover" /><p className="text-center text-caption text-on-surface-muted">{draft.files?.length || 1} sample image{(draft.files?.length || 1) === 1 ? '' : 's'}</p><div role="button" tabIndex={0} onClick={() => pictureInputRef.current?.click()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') pictureInputRef.current?.click(); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); onPicturesChange(event.dataTransfer.files); }} className="rounded-md border-2 border-dashed border-border-subtle p-sm text-center text-caption text-on-surface-muted hover:bg-surface-hover"><input ref={pictureInputRef} type="file" multiple accept="image/jpeg,image/jpg,image/png" className="hidden" onChange={(event) => { onPicturesChange(event.target.files); event.target.value = ''; }} />Drag or choose pictures (optional)</div><WebcamCapture label="Webcam" onCapture={(file) => onPicturesChange([file])} /></div>
      <div className="space-y-md">
        <SelectField label="Person type" value={draft.personType} onChange={(event) => setDraft({ ...draft, personType: event.target.value, semesterId: event.target.value === 'faculty' ? '' : draft.semesterId, courseOfferingIds: [] })}><option value="student">Student</option><option value="faculty">Faculty / staff</option></SelectField>
        <TextField label="Full name" value={draft.name} maxLength={200} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        <TextField label={draft.personType === 'faculty' ? 'Staff / employee ID (optional)' : 'Registration number (optional)'} value={draft.registrationNumber} maxLength={80} onChange={(event) => setDraft({ ...draft, registrationNumber: event.target.value.toUpperCase() })} />
        <SelectField label="Department" value={draft.departmentId} onChange={(event) => changeDepartment(event.target.value)}><option value="">Select department…</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</SelectField>
        {draft.personType === 'student' && <><SelectField label="Semester" value={draft.semesterId} onChange={(event) => setDraft({ ...draft, semesterId: event.target.value, courseOfferingIds: [] })}><option value="">Select semester…</option>{choices.map((item) => <option key={item.id} value={item.id}>{item.name}{item.semesterType ? ` — ${item.semesterType}` : ''}</option>)}</SelectField><TextField label="Batch number (optional)" value={draft.batchNumber} maxLength={80} onChange={(event) => setDraft({ ...draft, batchNumber: event.target.value })} /></>}
        {draft.personType === 'faculty' && <>
          <TextField label="Login email (optional)" type="email" autoComplete="off" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
          <CredentialPasswordField id={`bulk-password-${draft.id}`} label="Initial password (optional; 12+ characters)" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} minLength={12} required={false} />
          <CredentialPasswordField id={`bulk-confirm-password-${draft.id}`} label="Confirm password (optional)" value={draft.confirmPassword} onChange={(event) => setDraft({ ...draft, confirmPassword: event.target.value })} minLength={12} required={false} invalid={draft.password && draft.confirmPassword && draft.password !== draft.confirmPassword} />
          <p className="text-caption text-on-surface-muted">Leave email and password empty for a scheduling-only faculty record. If either is entered, both are required.</p>
          {draft.password && draft.confirmPassword && draft.password !== draft.confirmPassword && <p role="alert" className="text-body-sm text-status-error">Passwords do not match.</p>}
        </>}
      </div>
    </div>
    {!validBulkCandidate(draft) && <p role="alert" className="mt-md text-body-sm text-status-error">Complete the name, department, and student academic details. Faculty login fields may be empty, but must be complete when used.</p>}
  </Modal>;
}

export default function BulkEnrollPage() {
  const toast = useToast();
  const { role } = useAuth();
  const [catalog, setCatalog] = useState({ departments: [], semesters: [], offerings: [] });
  const [defaultDepartmentId, setDefaultDepartmentId] = useState('');
  const [defaultPersonType, setDefaultPersonType] = useState('student');
  const [authorized, setAuthorized] = useState(false);
  const [items, setItems] = useState([]);
  const [editDraft, setEditDraft] = useState(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const inputRef = useRef(null);
  const previewUrls = useRef(new Set());

  useEffect(() => { managementApi.academicCatalog().then((data) => { const departments = data.departments || []; setCatalog({ departments, semesters: data.semesters || [], offerings: data.offerings || [] }); if (role === 'department_admin' || departments.length === 1) setDefaultDepartmentId(departments[0]?.id || ''); }).catch((error) => toast.error(error.message)); }, [role, toast]);
  useEffect(() => () => { for (const url of previewUrls.current) URL.revokeObjectURL(url); }, []);

  const addFiles = useCallback((fileList) => {
    const incoming = Array.from(fileList);
    const rejected = incoming.filter((file) => !/^image\/(jpeg|jpg|png)$/.test(file.type) || file.size > 10 * 1024 * 1024);
    const existing = new Set(items.map((item) => candidateKey(item.file)));
    const accepted = incoming.filter((file) => { const key = candidateKey(file); if (!/^image\/(jpeg|jpg|png)$/.test(file.type) || file.size > 10 * 1024 * 1024 || existing.has(key)) return false; existing.add(key); return true; });
    if (rejected.length) toast.error(`${rejected.length} file(s) rejected. Use JPG/PNG up to 10 MB.`);
    if (accepted.length < incoming.length - rejected.length) toast.error('Duplicate photos were skipped.');
    if (!accepted.length) return;
    const grouped = new Map();
    accepted.forEach((file) => {
      const path = file.webkitRelativePath || file.name;
      const parts = path.split('/').filter(Boolean);
      const folder = parts.length > 2 ? parts[parts.length - 2] : '';
      const key = folder ? parts.slice(0, -1).join('/') : candidateKey(file);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(file);
    });
    const additions = [...grouped.values()].map((files) => { const file = files[0]; const pathParts = (file.webkitRelativePath || '').split('/').filter(Boolean); const folderName = pathParts.length > 2 ? pathParts[pathParts.length - 2] : ''; const parsed = folderName ? { registrationNumber: '', name: folderName.replace(/[_-]+/g, ' ').trim() } : identityFromFilename(file.name); const previewUrl = URL.createObjectURL(file); previewUrls.current.add(previewUrl); return { id: ++idSeq, file, files, previewUrl, ...parsed, personType: defaultPersonType, departmentId: defaultDepartmentId, semesterId: '', batchNumber: pathParts[0] && pathParts.length > 2 ? pathParts[0] : '', courseOfferingIds: [], email: '', password: '', confirmPassword: '', progress: 0, status: 'pending', error: null }; });
    setItems((previous) => [...previous, ...additions]);
  }, [defaultDepartmentId, defaultPersonType, items, toast]);

  const updateItem = (id, patch) => setItems((previous) => previous.map((item) => item.id === id ? { ...item, ...patch } : item));
  const replaceDraftPictures = (fileList) => {
    const pictures = Array.from(fileList || []);
    if (!pictures.length) return;
    if (pictures.some((file) => !/^image\/(jpeg|jpg|png)$/.test(file.type) || file.size > 10 * 1024 * 1024)) {
      toast.error('Use JPG/PNG pictures up to 10 MB each.');
      return;
    }
    if (editDraft.replacementPreviewUrl) {
      URL.revokeObjectURL(editDraft.replacementPreviewUrl);
      previewUrls.current.delete(editDraft.replacementPreviewUrl);
    }
    const replacementPreviewUrl = URL.createObjectURL(pictures[0]);
    previewUrls.current.add(replacementPreviewUrl);
    setEditDraft({ ...editDraft, file: pictures[0], files: pictures, previewUrl: replacementPreviewUrl, replacementPreviewUrl });
  };
  const closeEditor = () => {
    if (editDraft?.replacementPreviewUrl) {
      URL.revokeObjectURL(editDraft.replacementPreviewUrl);
      previewUrls.current.delete(editDraft.replacementPreviewUrl);
    }
    setEditDraft(null);
  };
  const removeItem = (id) => setItems((previous) => { const target = previous.find((item) => item.id === id); if (target) { URL.revokeObjectURL(target.previewUrl); previewUrls.current.delete(target.previewUrl); } return previous.filter((item) => item.id !== id); });
  const runEnrollment = async () => {
    const pending = items.filter((item) => item.status === 'pending' || item.status === 'error'); let failed = 0;
    for (const item of pending) {
      updateItem(item.id, { status: 'encoding', progress: 0, error: null });
      try {
        if (!authorized) throw new Error('Confirm biometric authorization before enrolling the batch.');
        const files = item.files || [item.file];
        let result;
        for (let index = 0; index < files.length; index += 1) {
          result = await enrollIdentityWithProgress(files[index], item.name, (progress) => updateItem(item.id, { progress: Math.round(((index + progress / 100) / files.length) * 100) }), { registrationNumber: item.registrationNumber, departmentId: item.departmentId, personType: item.personType, semesterId: item.semesterId, batchNumber: item.batchNumber, idempotencyKey: `bulk-${item.id}-${index}-${files[index].lastModified}` });
        }
        if (item.personType === 'faculty') {
          const createLogin = Boolean(item.email.trim() && item.password);
          await managementApi.createTeacher({ personId: result.person_id, name: item.name.trim(), specialization: '', email: createLogin ? item.email.trim() : undefined, password: createLogin ? item.password : undefined, departmentId: item.departmentId, schedulingOnly: !createLogin });
        }
        updateItem(item.id, { status: 'done', progress: 100 });
      }
      catch (error) { failed += 1; updateItem(item.id, { status: 'error', error: error.message || 'Enrollment failed.' }); }
    }
    if (!failed) toast.success('Bulk enrollment complete.'); else toast.error(`${failed} candidate(s) failed — correct details and retry.`);
  };
  const doneCount = items.filter((item) => item.status === 'done').length;
  const candidates = items.filter((item) => item.status === 'pending' || item.status === 'error');
  const duplicateIds = duplicateRegistrationNumbers(items);
  const canRun = candidates.length > 0 && candidates.every(validBulkCandidate) && duplicateIds.size === 0;
  const isRunning = items.some((item) => item.status === 'encoding');
  const scopedDepartment = catalog.departments.find((item) => item.id === defaultDepartmentId) || catalog.departments[0];

  return <div className="max-w-5xl">
    <div className="flex items-center gap-md mb-md"><div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center"><Layers className="w-5 h-5 text-primary" /></div><div><h1 className="text-headline-lg text-on-surface">Bulk enrollment</h1><p className="text-body-sm text-on-surface-variant">Select passport-style photos, then review each student or faculty record before enrollment.</p></div></div>
    <div className="grid gap-md mb-md sm:grid-cols-2"><SelectField label="Default person type for new photos" value={defaultPersonType} onChange={(event) => setDefaultPersonType(event.target.value)}><option value="student">Student</option><option value="faculty">Faculty / staff</option></SelectField>{role === 'org_admin' ? <SelectField label="Default department for new photos" value={defaultDepartmentId} onChange={(event) => setDefaultDepartmentId(event.target.value)}><option value="">Select department…</option>{catalog.departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</SelectField> : <div className="rounded-lg border border-primary bg-primary-soft px-md py-sm text-body-sm"><span className="block text-caption font-semibold uppercase tracking-wider text-primary">Department scope</span><span className="font-semibold">{scopedDepartment ? `${scopedDepartment.code} — ${scopedDepartment.name}` : 'Assigned department unavailable'}</span><span className="mt-xs block text-caption text-on-surface-muted">This department is applied automatically to every person in the batch.</span></div>}</div>
    <div onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setIsDragActive(true); }} onDragLeave={() => setIsDragActive(false)} onDrop={(event) => { event.preventDefault(); setIsDragActive(false); addFiles(event.dataTransfer.files); }} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inputRef.current?.click(); } }} className={`flex flex-col items-center justify-center w-full min-h-[180px] border-2 border-dashed rounded-xl cursor-pointer transition-colors ${isDragActive ? 'border-accent-cyan bg-primary-soft' : 'border-border-subtle-light bg-surface-base hover:bg-surface-hover'}`}><input ref={inputRef} type="file" multiple webkitdirectory="true" directory="true" accept="image/jpeg,image/jpg,image/png" className="hidden" onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} /><UploadCloud className="w-8 h-8 text-on-surface-variant mb-sm" /><p className="font-medium">Choose a batch folder or multiple photos</p><p className="text-body-sm text-on-surface-muted">Recommended: Batch 6 / Student Name / 5–10 JPG or PNG images · 10 MB maximum each</p></div>
    {items.length > 0 && <div className="mt-lg grid gap-md sm:grid-cols-2 lg:grid-cols-3">{items.map((item) => { const duplicate = duplicateIds.has(item.registrationNumber.trim().toUpperCase()); return <article key={item.id} className="flat-card p-md"><div className="flex gap-md"><img src={item.previewUrl} alt={`Passport preview for ${item.name || item.file.name}`} className="h-32 w-24 shrink-0 rounded-md border border-border-subtle object-cover" /><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-xs"><div><p className="font-semibold break-words">{item.name || 'Name required'}</p><p className="text-caption text-on-surface-muted break-all">{item.registrationNumber || 'ID required'}</p></div>{item.status === 'done' ? <CheckCircle2 className="w-5 h-5 text-status-success" /> : item.status === 'error' ? <XCircle className="w-5 h-5 text-status-error" /> : item.status === 'encoding' ? <Loader2 className="w-5 h-5 text-primary animate-spin" /> : null}</div><p className="text-caption mt-xs capitalize">{item.personType}</p><p className={`text-caption mt-xs ${validBulkCandidate(item) && !duplicate ? 'text-status-success' : 'text-status-error'}`}>{duplicate ? 'Duplicate ID in this batch — change one ID' : validBulkCandidate(item) ? (item.status === 'done' ? 'Enrolled' : 'Ready to enroll') : `Needs: ${missingBulkFields(item).join(', ')}`}</p></div></div><div className="mt-sm h-1.5 rounded-full bg-surface-hover overflow-hidden"><div className={`h-full ${item.status === 'error' ? 'bg-status-error' : 'bg-primary'}`} style={{ width: `${item.progress}%` }} /></div>{item.error && <p role="alert" className="text-caption text-status-error mt-xs">{item.error}</p>}<div className="mt-sm flex justify-between"><button type="button" className="btn-secondary min-h-[44px] px-sm rounded-md inline-flex items-center gap-xs" disabled={item.status === 'encoding' || item.status === 'done'} onClick={() => setEditDraft({ ...item })}><Pencil className="w-4 h-4" />Edit</button><button type="button" onClick={() => removeItem(item.id)} disabled={item.status === 'encoding'} className="min-h-[44px] min-w-[44px] rounded-md text-on-surface-muted hover:bg-surface-hover disabled:opacity-30" aria-label={`Remove ${item.name || item.file.name}`}><X className="w-4 h-4 mx-auto" /></button></div></article>; })}</div>}
    {items.length > 0 && <section aria-label="Batch readiness" className="mt-lg space-y-sm border-t-2 border-border-subtle pt-md"><div className="flex items-start gap-sm rounded-lg border border-status-info-border bg-status-info-bg p-md text-body-sm"><input id="bulk-authorization" type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} className="mt-1 h-4 w-4" /><label htmlFor="bulk-authorization">I confirm this batch is authorized and the applicable biometric privacy notice has been provided.</label></div><div className="flex flex-wrap items-center justify-between gap-md"><p className="text-body-sm">{doneCount} of {items.length} enrolled · {candidates.filter((item) => validBulkCandidate(item) && !duplicateIds.has(item.registrationNumber.trim().toUpperCase())).length} ready · {candidates.filter((item) => !validBulkCandidate(item)).length} need edits{duplicateIds.size ? ` · ${duplicateIds.size} duplicate ID${duplicateIds.size > 1 ? 's' : ''}` : ''}</p><button type="button" onClick={runEnrollment} disabled={!canRun || isRunning} className="btn-primary min-h-[44px] px-lg rounded-lg disabled:opacity-40">{isRunning ? 'Enrolling…' : 'Enroll valid batch'}</button></div>{!authorized && <p className="text-caption text-on-surface-muted">Confirm authorization above before enrolling.</p>}</section>}
    <CandidateEditor draft={editDraft} setDraft={setEditDraft} departments={catalog.departments} semesters={catalog.semesters} onPicturesChange={replaceDraftPictures} onClose={closeEditor} onSave={() => { const current = items.find((item) => item.id === editDraft.id); if (editDraft.replacementPreviewUrl && current?.previewUrl) { URL.revokeObjectURL(current.previewUrl); previewUrls.current.delete(current.previewUrl); } updateItem(editDraft.id, { file: editDraft.file, files: editDraft.files, previewUrl: editDraft.previewUrl, name: editDraft.name.trim(), registrationNumber: editDraft.registrationNumber.trim().toUpperCase(), personType: editDraft.personType, departmentId: editDraft.departmentId, semesterId: editDraft.personType === 'student' ? editDraft.semesterId : '', batchNumber: editDraft.personType === 'student' ? editDraft.batchNumber.trim() : '', email: editDraft.personType === 'faculty' ? editDraft.email.trim() : '', password: editDraft.personType === 'faculty' ? editDraft.password : '', confirmPassword: editDraft.personType === 'faculty' ? editDraft.confirmPassword : '' }); setEditDraft(null); }} />
  </div>;
}
