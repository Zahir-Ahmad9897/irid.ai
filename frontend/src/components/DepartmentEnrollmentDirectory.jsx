import React, { useEffect, useRef, useState } from 'react';
import { Briefcase, GraduationCap, ImagePlus, Pencil, Search, Trash2, UserCheck, Users, X } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { addIdentitySample, deleteTenantIdentity, enrollIdentity } from '../api.js';
import LatestItems from './LatestItems.jsx';
import { DEFAULT_PREVIEW_COUNT, LOAD_MORE_COUNT } from '../lib/latestItems.js';
import { currentSemester, expectedCompletionYear } from '../lib/studentProgression.js';

const emptyState = { loading: true, error: '', enrollments: [], total: 0, filtered: 0 };

export default function DepartmentEnrollmentDirectory({ organizationWide = false }) {
  const [query, setQuery] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [enrollmentYear, setEnrollmentYear] = useState('');
  const [departments, setDepartments] = useState([]);
  const [directoryType, setDirectoryType] = useState('student');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [counts, setCounts] = useState({ student: 0, faculty: 0 });
  const [state, setState] = useState(emptyState);
  const [visibleCount, setVisibleCount] = useState(DEFAULT_PREVIEW_COUNT);
  const pageCache = useRef({ key: '', pages: new Map() });
  const [editing, setEditing] = useState(null);
  const [deletion, setDeletion] = useState(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const messageRef = useRef(null);
  const actionPanelRef = useRef(null);
  const clearEditPhotos = (draft = editing) => (draft?.photoPreviews || []).forEach((url) => URL.revokeObjectURL(url));
  const closeEditor = () => { clearEditPhotos(); setEditing(null); };
  const selectEditPhotos = (selected) => {
    const candidates = Array.from(selected || []);
    const accepted = candidates.filter((file) => /^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= 10 * 1024 * 1024).slice(0, 10);
    clearEditPhotos();
    setEditing((current) => ({ ...current, photos: accepted, photoPreviews: accepted.map((file) => URL.createObjectURL(file)) }));
    if (candidates.length && !accepted.length) setMessage({ type: 'error', text: 'Choose 1-10 JPG, PNG, or WebP images under 10 MB each.' });
    else if (candidates.length > accepted.length) setMessage({ type: 'warning', text: 'Only the first 10 valid images were selected.' });
    else setMessage(null);
  };
  const reload = () => { pageCache.current = { key: '', pages: new Map() }; setVisibleCount((value) => value + 0.001); };

  useEffect(() => {
    if (!organizationWide) return;
    managementApi.academicCatalog().then((catalog) => setDepartments(catalog.departments || [])).catch(() => setDepartments([]));
  }, [organizationWide]);

  useEffect(() => {
    let active = true;
    Promise.all([
      managementApi.listDepartmentEnrollments('', 'student', 1, 1, departmentId, enrollmentYear),
      managementApi.listDepartmentEnrollments('', 'faculty', 1, 1, departmentId, ''),
    ]).then(([students, faculty]) => {
      if (active) setCounts({ student: students.totalEnrolled || 0, faculty: faculty.totalEnrolled || 0 });
    }).catch(() => {});
    return () => { active = false; };
  }, [departmentId, enrollmentYear, visibleCount]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const key = JSON.stringify([query.trim(), directoryType, departmentId, enrollmentYear, includeArchived]);
        if (pageCache.current.key !== key) pageCache.current = { key, pages: new Map() };
        const cache = pageCache.current.pages;
        const pages = await Promise.all(Array.from({ length: Math.ceil(visibleCount / LOAD_MORE_COUNT) }, async (_, index) => {
          const page = index + 1;
          if (cache.has(page)) return cache.get(page);
          const data = await managementApi.listDepartmentEnrollments(query.trim(), directoryType, page, LOAD_MORE_COUNT, departmentId, directoryType === 'student' ? enrollmentYear : '', includeArchived);
          cache.set(page, data);
          return data;
        }));
        if (active) setState({ loading: false, error: '', enrollments: pages.flatMap((data) => data.enrollments || []), total: pages[0]?.totalEnrolled || 0, filtered: pages[0]?.filteredCount || 0 });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, enrollments: [], total: 0, filtered: 0 });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, directoryType, visibleCount, departmentId, enrollmentYear, includeArchived]);

  useEffect(() => {
    if (!message) return;
    window.requestAnimationFrame(() => {
      messageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      messageRef.current?.focus({ preventScroll: true });
    });
  }, [message]);

  useEffect(() => {
    if (!editing && !deletion) return;
    window.requestAnimationFrame(() => {
      actionPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      actionPanelRef.current?.focus({ preventScroll: true });
    });
  }, [editing?.id, deletion?.id]);

  const saveEdit = async (event) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    if ((editing.password || editing.confirmPassword) && (editing.password.length < 12 || editing.password !== editing.confirmPassword)) {
      setBusy(false); setMessage({ type: 'error', text: 'New passwords must match and contain at least 12 characters.' }); return;
    }
    try {
      await managementApi.updatePerson(editing.id, editing);
      let uploaded = 0;
      for (let index = 0; index < (editing.photos || []).length; index += 1) {
        const file = editing.photos[index];
        try {
          const idempotencyKey = `edit-${editing.id}-${index}-${file.lastModified}-${file.size}`;
          if (!editing.biometricEnrolled && index === 0) {
            await enrollIdentity(file, editing.name.trim(), editing.registrationNumber.trim().toUpperCase(), {
              departmentId: editing.departmentId,
              personType: editing.personType,
              batchNumber: editing.personType === 'student' ? editing.batchNumber : undefined,
              enrollmentYear: editing.personType === 'student' ? Number(editing.enrollmentYear) : undefined,
              intakeTerm: editing.personType === 'student' ? editing.intakeTerm : undefined,
              idempotencyKey,
            });
          } else {
            await addIdentitySample(editing.id, file, idempotencyKey);
          }
          uploaded += 1;
        } catch (error) {
          setMessage({ type: 'error', text: `Profile saved and ${uploaded} of ${editing.photos.length} recognition images added. Image ${index + 1} failed: ${error.message}` });
          reload();
          return;
        }
      }
      clearEditPhotos(editing);
      setEditing(null); setMessage({ type: 'success', text: uploaded ? `Profile updated and ${uploaded} recognition image${uploaded === 1 ? '' : 's'} added.` : 'Profile updated successfully.' }); reload();
    } catch (error) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const confirmDelete = async () => {
    if (!deletion || reason.trim().length < 5) return;
    setBusy(true); setMessage(null);
    try {
      if (deletion.biometricEnrolled && deletion.biometricIdentityId) await deleteTenantIdentity(deletion.biometricIdentityId);
      if (deletion.managedProfile) await managementApi.archivePerson(deletion.id, reason.trim());
      setDeletion(null); setReason(''); setMessage({ type: 'success', text: `${directoryType === 'faculty' ? 'Faculty' : 'Student'} profile archived successfully.` }); reload();
    } catch (error) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const restorePerson = async (entry) => {
    setBusy(true); setMessage(null);
    try { await managementApi.restorePerson(entry.id); setMessage({ type: 'success', text: `${entry.personType === 'faculty' ? 'Faculty' : 'Student'} profile restored successfully.` }); reload(); }
    catch (error) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  return <div className="max-w-6xl animate-slide-up space-y-lg">
    <header className="flex items-start gap-md"><div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center"><Users className="w-5 h-5 text-primary" aria-hidden="true" /></div><div>
      <h1 className="text-headline-lg text-on-surface">Students &amp; faculty</h1>
      <p className="text-body-sm text-on-surface-muted">{organizationWide ? 'Manage registered people across every department, including records awaiting biometric enrollment.' : 'Manage students and faculty in your assigned department.'}</p>
    </div></header>

    <div className="flat-card p-xs" role="tablist" aria-label="Directory type"><div className="grid grid-cols-2 gap-xs">
      {[{id:'student',label:'Students',Icon:GraduationCap},{id:'faculty',label:'Faculty',Icon:Briefcase}].map(({id,label,Icon})=><button key={id} type="button" role="tab" aria-selected={directoryType===id} onClick={()=>{setDirectoryType(id);setQuery('');setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className={`flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md text-body-sm font-medium transition-colors ${directoryType===id?'bg-primary text-on-primary':'text-on-surface-variant hover:bg-primary-soft'}`}><Icon className="w-4 h-4" aria-hidden="true"/>{label}<span className={`rounded-full px-2 py-0.5 text-caption ${directoryType===id?'bg-black/10 text-on-primary':'bg-surface-hover text-on-surface'}`}>{counts[id]}</span></button>)}
    </div></div>

    <section className="flat-card overflow-hidden" aria-labelledby="enrollment-list-title">
      <div className="p-lg border-b border-border-subtle grid gap-md lg:grid-cols-[1fr_16rem_16rem_18rem] lg:items-end"><div><h2 id="enrollment-list-title" className="text-headline-md text-on-surface">Registered {directoryType==='faculty'?'faculty':'students'}</h2><p className="text-body-sm text-on-surface-muted mt-xs">{state.loading ? 'Loading records…' : `${state.filtered} matching record(s)`}</p></div>
        {organizationWide && <label className="block text-label-md text-on-surface">Department<select value={departmentId} onChange={(event)=>{setDepartmentId(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="">All departments</option>{departments.map((department)=><option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label>}
        {organizationWide && directoryType === 'student' && <label className="block text-label-md text-on-surface">Four-year cohort<select value={enrollmentYear} onChange={(event)=>{setEnrollmentYear(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="">All cohorts</option>{Array.from({length:12},(_,index)=>new Date().getFullYear()-index).map((year)=><option key={year} value={year}>{year}–{year+4}</option>)}</select></label>}
        <label className="block text-label-md text-on-surface">Search directory<div className="relative mt-xs"><Search className="absolute left-sm top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" aria-hidden="true" /><input type="search" value={query} onChange={(event)=>{setQuery(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="w-full min-h-[44px] pl-xl pr-md py-sm rounded-md input-flat text-body-md" placeholder="Name or registration number" /></div></label>
        <label className="flex min-h-[44px] items-center gap-sm text-label-md text-on-surface"><input type="checkbox" checked={includeArchived} onChange={(event)=>{setIncludeArchived(event.target.checked);setVisibleCount(DEFAULT_PREVIEW_COUNT);}}/><span>Include archived profiles</span></label>
      </div>
      {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
      {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading enrollments…</p> : state.enrollments.length === 0 ? <div className="p-xl text-center"><UserCheck className="w-7 h-7 mx-auto text-on-surface-muted" aria-hidden="true" /><h3 className="text-label-md text-on-surface mt-sm">{query ? 'No matching registration' : 'No registered identities'}</h3><p className="text-body-sm text-on-surface-muted mt-xs">Department registrations appear here even before biometric enrollment.</p></div>
        : <LatestItems items={state.enrollments} total={state.filtered} onMore={setVisibleCount} resetKey={`${directoryType}:${query}:${departmentId}:${includeArchived}`} noun={directoryType === 'faculty' ? 'faculty members' : 'students'} className="border-t border-border-subtle p-md">{(items) => <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted"><th className="px-md py-sm">Identity</th><th className="px-md py-sm">Registration / teacher ID</th><th className="px-md py-sm">Cohort / specialization</th><th className="px-md py-sm">Department</th><th className="px-md py-sm">Status</th><th className="px-md py-sm">Actions</th></tr></thead><tbody>{items.map((entry)=><tr key={entry.id} className={`border-b border-border-subtle last:border-0 ${entry.archivedAt?'opacity-70':''}`}><td className="px-md py-md text-body-sm font-semibold">{entry.name}{entry.archivedAt&&<span className="ml-sm rounded-full bg-surface-hover px-sm py-xs text-caption">Archived</span>}</td><td className="px-md py-md text-body-sm">{entry.registrationNumber||(entry.managedProfile?'Not assigned':'Legacy biometric record')}</td><td className="px-md py-md text-body-sm">{entry.personType==='faculty' ? (entry.specialization||'Not specified') : <>{entry.currentSemester ? `Semester ${entry.currentSemester}` : 'Not currently active'}{entry.batchNumber&&<span className="block text-caption">Batch {entry.batchNumber} · {entry.enrollmentYear}–{entry.expectedCompletionYear}</span>}</>}</td><td className="px-md py-md text-body-sm">{entry.departmentName}<span className="block text-caption text-on-surface-muted">{entry.departmentCode}</span></td><td className="px-md py-md text-body-sm">{entry.archivedAt?'Archived':entry.biometricEnrolled?'Biometric enrolled':'Awaiting enrollment'}</td><td className="px-md py-md">{entry.archivedAt?<button type="button" disabled={busy} onClick={()=>restorePerson(entry)} className="btn-secondary min-h-[40px] rounded-md px-md">Restore</button>:<div className="flex gap-xs"><button type="button" disabled={!entry.managedProfile} onClick={()=>{setDeletion(null);clearEditPhotos();setEditing({...entry,password:'',confirmPassword:'',photos:[],photoPreviews:[]});}} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-sm disabled:opacity-40"><Pencil className="h-4 w-4" aria-hidden="true"/>Edit</button><button type="button" onClick={()=>{closeEditor();setDeletion(entry);setReason('');setMessage(null);}} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-sm text-status-error"><Trash2 className="h-4 w-4" aria-hidden="true"/>Archive</button></div>}</td></tr>)}</tbody></table></div>}</LatestItems>}
    </section>
    {message && <div ref={messageRef} tabIndex={-1} className="scroll-mt-24 outline-none"><StatusBanner type={message.type} message={message.text}/></div>}

    {editing && <section ref={actionPanelRef} tabIndex={-1} aria-labelledby="edit-person-title" className="admin-action-panel flat-card border-primary p-lg"><h2 id="edit-person-title" className="text-headline-md">Edit {editing.personType === 'faculty' ? 'faculty' : 'student'} profile</h2><form onSubmit={saveEdit} className="mt-md grid gap-md sm:grid-cols-2">
      <label className="text-label-md">Full name *<input required value={editing.name||''} onChange={(e)=>setEditing({...editing,name:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>
      <label className="text-label-md">{editing.personType==='faculty'?'Teacher ID':'Registration number'} *<input required value={editing.registrationNumber||''} onChange={(e)=>setEditing({...editing,registrationNumber:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>
      {organizationWide ? <label className="text-label-md">Department *<select required value={editing.departmentId||''} onChange={(e)=>setEditing({...editing,departmentId:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md">{departments.map((department)=><option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label> : <input type="hidden" value={editing.departmentId||''} readOnly/>}
      {editing.personType==='student' ? <><label className="text-label-md">Batch / cohort identifier *<input required value={editing.batchNumber||''} onChange={(e)=>setEditing({...editing,batchNumber:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label><label className="text-label-md">Enrollment year *<input required type="number" min="2000" max="2100" value={editing.enrollmentYear||''} onChange={(e)=>setEditing({...editing,enrollmentYear:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label><label className="text-label-md">Intake term<select value={editing.intakeTerm||'fall'} onChange={(e)=>setEditing({...editing,intakeTerm:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="fall">Fall</option><option value="spring">Spring</option></select></label><p className="text-body-sm text-on-surface-muted self-end">Current semester: {currentSemester(editing.enrollmentYear,new Date(),editing.intakeTerm||'fall') || 'outside active degree period'}<span className="block">Expected completion: {expectedCompletionYear(editing.enrollmentYear) ? `${editing.intakeTerm==='spring'?'Spring':'Fall'} ${expectedCompletionYear(editing.enrollmentYear)}` : '—'}</span></p></> : <label className="text-label-md">Specialization *<input required value={editing.specialization||''} onChange={(e)=>setEditing({...editing,specialization:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>}
      <label className="text-label-md">Login email<input type="email" value={editing.email||''} onChange={(e)=>setEditing({...editing,email:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md" placeholder="No login account linked"/></label>
      <label className="text-label-md">New password<input type="password" minLength="12" autoComplete="new-password" value={editing.password||''} onChange={(e)=>setEditing({...editing,password:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md" placeholder="Leave blank to keep current password"/></label>
      <label className="text-label-md">Confirm new password<input type="password" minLength="12" autoComplete="new-password" value={editing.confirmPassword||''} onChange={(e)=>setEditing({...editing,confirmPassword:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md" placeholder="Repeat the new password"/></label>
      <p className="text-body-sm text-on-surface-muted self-end">Passwords are never displayed. Enter both password fields only when resetting access.</p>
      <div className="sm:col-span-2 space-y-sm"><label className="text-label-md" htmlFor="edit-recognition-images">Recognition images (optional)</label><label htmlFor="edit-recognition-images" className="flex min-h-[52px] cursor-pointer items-center justify-center gap-sm rounded-md border border-dashed border-border-subtle px-md text-body-sm font-semibold text-primary hover:bg-primary-soft"><ImagePlus className="h-5 w-5" aria-hidden="true"/>Select up to 10 images</label><input id="edit-recognition-images" type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(event)=>selectEditPhotos(event.target.files)}/><p className="text-caption text-on-surface-muted">Each image must show one face. Images are prepared in your browser and used only to add recognition samples.</p>{editing.photoPreviews?.length > 0 && <div className="grid grid-cols-3 gap-sm sm:grid-cols-5">{editing.photoPreviews.map((url,index)=><div key={url} className="relative aspect-square overflow-hidden rounded-md border border-border-subtle"><img src={url} alt={`Selected recognition image ${index+1}`} className="h-full w-full object-cover"/><button type="button" aria-label={`Remove recognition image ${index+1}`} onClick={()=>{URL.revokeObjectURL(url);setEditing((current)=>({...current,photos:current.photos.filter((_,itemIndex)=>itemIndex!==index),photoPreviews:current.photoPreviews.filter((_,itemIndex)=>itemIndex!==index)}));}} className="absolute right-xs top-xs grid h-8 w-8 place-items-center rounded-md bg-surface-elevated text-on-surface shadow"><X className="h-4 w-4" aria-hidden="true"/></button></div>)}</div>}</div>
      <div className="sm:col-span-2 flex gap-sm"><button disabled={busy} className="btn-primary min-h-[44px] rounded-md px-lg">{busy ? 'Saving…' : 'Save changes'}</button><button type="button" disabled={busy} onClick={closeEditor} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div>
    </form></section>}

    {deletion && <section ref={actionPanelRef} tabIndex={-1} role="alert" aria-labelledby="delete-person-title" className="admin-action-panel flat-card space-y-md border-status-error-border p-lg"><div><h2 id="delete-person-title" className="text-headline-md">Archive {deletion.name}</h2><p className="text-body-sm text-on-surface-muted">This removes the profile from active lists without deleting referenced database history. You can find and restore it later with Include archived profiles.</p></div><label className="block text-label-md">Archive reason *<textarea value={reason} onChange={(e)=>setReason(e.target.value)} maxLength="500" className="input-flat mt-xs min-h-[88px] w-full rounded-md p-md"/></label><div className="flex gap-sm"><button type="button" disabled={busy||reason.trim().length<5} onClick={confirmDelete} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-40">Archive profile</button><button type="button" onClick={()=>setDeletion(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
  </div>;
}
