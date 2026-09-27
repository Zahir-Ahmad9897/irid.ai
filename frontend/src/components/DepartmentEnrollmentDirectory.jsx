import React, { useEffect, useRef, useState } from 'react';
import { Briefcase, GraduationCap, Pencil, Search, Trash2, UserCheck, Users } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { deleteTenantIdentity } from '../api.js';
import LatestItems from './LatestItems.jsx';
import { DEFAULT_PREVIEW_COUNT, LOAD_MORE_COUNT } from '../lib/latestItems.js';

const emptyState = { loading: true, error: '', enrollments: [], total: 0, filtered: 0 };

export default function DepartmentEnrollmentDirectory({ organizationWide = false }) {
  const [query, setQuery] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [enrollmentYear, setEnrollmentYear] = useState('');
  const [departments, setDepartments] = useState([]);
  const [directoryType, setDirectoryType] = useState('student');
  const [counts, setCounts] = useState({ student: 0, faculty: 0 });
  const [state, setState] = useState(emptyState);
  const [visibleCount, setVisibleCount] = useState(DEFAULT_PREVIEW_COUNT);
  const pageCache = useRef({ key: '', pages: new Map() });
  const [editing, setEditing] = useState(null);
  const [deletion, setDeletion] = useState(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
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
        const key = JSON.stringify([query.trim(), directoryType, departmentId, enrollmentYear]);
        if (pageCache.current.key !== key) pageCache.current = { key, pages: new Map() };
        const cache = pageCache.current.pages;
        const pages = await Promise.all(Array.from({ length: Math.ceil(visibleCount / LOAD_MORE_COUNT) }, async (_, index) => {
          const page = index + 1;
          if (cache.has(page)) return cache.get(page);
          const data = await managementApi.listDepartmentEnrollments(query.trim(), directoryType, page, LOAD_MORE_COUNT, departmentId, directoryType === 'student' ? enrollmentYear : '');
          cache.set(page, data);
          return data;
        }));
        if (active) setState({ loading: false, error: '', enrollments: pages.flatMap((data) => data.enrollments || []), total: pages[0]?.totalEnrolled || 0, filtered: pages[0]?.filteredCount || 0 });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, enrollments: [], total: 0, filtered: 0 });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, directoryType, visibleCount, departmentId, enrollmentYear]);

  const saveEdit = async (event) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      await managementApi.updatePerson(editing.id, editing);
      setEditing(null); setMessage({ type: 'success', text: 'Profile updated successfully.' }); reload();
    } catch (error) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const confirmDelete = async () => {
    if (!deletion || reason.trim().length < 5) return;
    setBusy(true); setMessage(null);
    try {
      if (deletion.managedProfile && deletion.biometricEnrolled && deletion.biometricIdentityId) {
        try {
          await managementApi.archivePerson(deletion.id, reason.trim());
        } catch (readinessError) {
          if (!readinessError.message.includes('active biometric enrollment')) throw readinessError;
          await deleteTenantIdentity(deletion.biometricIdentityId);
          await managementApi.archivePerson(deletion.id, reason.trim());
        }
      } else {
        if (deletion.biometricEnrolled && deletion.biometricIdentityId) await deleteTenantIdentity(deletion.biometricIdentityId);
        if (deletion.managedProfile) await managementApi.archivePerson(deletion.id, reason.trim());
      }
      setDeletion(null); setReason(''); setMessage({ type: 'success', text: `${directoryType === 'faculty' ? 'Faculty' : 'Student'} profile deleted successfully.` }); reload();
    } catch (error) { setMessage({ type: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  return <div className="max-w-6xl animate-slide-up space-y-lg">
    <header className="flex items-start gap-md"><div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center"><Users className="w-5 h-5 text-primary" aria-hidden="true" /></div><div>
      <h1 className="text-headline-lg text-on-surface">Students &amp; faculty</h1>
      <p className="text-body-sm text-on-surface-muted">{organizationWide ? 'Manage registered people across every department, including records awaiting biometric enrollment.' : 'Manage students and faculty in your assigned department.'}</p>
    </div></header>

    <div className="flat-card p-xs" role="tablist" aria-label="Directory type"><div className="grid grid-cols-2 gap-xs">
      {[{id:'student',label:'Students',Icon:GraduationCap},{id:'faculty',label:'Faculty',Icon:Briefcase}].map(({id,label,Icon})=><button key={id} type="button" role="tab" aria-selected={directoryType===id} onClick={()=>{setDirectoryType(id);setQuery('');setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className={`flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md text-body-sm font-medium transition-colors ${directoryType===id?'bg-primary text-white':'text-on-surface-variant hover:bg-primary-soft'}`}><Icon className="w-4 h-4" aria-hidden="true"/>{label}<span className={`rounded-full px-2 py-0.5 text-caption ${directoryType===id?'bg-white/20 text-white':'bg-surface-hover text-on-surface'}`}>{counts[id]}</span></button>)}
    </div></div>

    <section className="flat-card overflow-hidden" aria-labelledby="enrollment-list-title">
      <div className="p-lg border-b border-border-subtle grid gap-md lg:grid-cols-[1fr_16rem_16rem_18rem] lg:items-end"><div><h2 id="enrollment-list-title" className="text-headline-md text-on-surface">Registered {directoryType==='faculty'?'faculty':'students'}</h2><p className="text-body-sm text-on-surface-muted mt-xs">{state.loading ? 'Loading records…' : `${state.filtered} matching record(s)`}</p></div>
        {organizationWide && <label className="block text-label-md text-on-surface">Department<select value={departmentId} onChange={(event)=>{setDepartmentId(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="">All departments</option>{departments.map((department)=><option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label>}
        {organizationWide && directoryType === 'student' && <label className="block text-label-md text-on-surface">Four-year cohort<select value={enrollmentYear} onChange={(event)=>{setEnrollmentYear(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="">All cohorts</option>{Array.from({length:12},(_,index)=>new Date().getFullYear()-index).map((year)=><option key={year} value={year}>{year}–{year+4}</option>)}</select></label>}
        <label className="block text-label-md text-on-surface">Search directory<div className="relative mt-xs"><Search className="absolute left-sm top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" aria-hidden="true" /><input type="search" value={query} onChange={(event)=>{setQuery(event.target.value);setVisibleCount(DEFAULT_PREVIEW_COUNT);}} className="w-full min-h-[44px] pl-xl pr-md py-sm rounded-md input-flat text-body-md" placeholder="Name or registration number" /></div></label>
      </div>
      {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
      {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading enrollments…</p> : state.enrollments.length === 0 ? <div className="p-xl text-center"><UserCheck className="w-7 h-7 mx-auto text-on-surface-muted" aria-hidden="true" /><h3 className="text-label-md text-on-surface mt-sm">{query ? 'No matching registration' : 'No registered identities'}</h3><p className="text-body-sm text-on-surface-muted mt-xs">Department registrations appear here even before biometric enrollment.</p></div>
        : <LatestItems items={state.enrollments} total={state.filtered} onMore={setVisibleCount} resetKey={`${directoryType}:${query}:${departmentId}`} noun={directoryType === 'faculty' ? 'faculty members' : 'students'} className="border-t border-border-subtle p-md">{(items) => <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted"><th className="px-md py-sm">Identity</th><th className="px-md py-sm">Registration / teacher ID</th><th className="px-md py-sm">Cohort / specialization</th><th className="px-md py-sm">Department</th><th className="px-md py-sm">Biometric status</th><th className="px-md py-sm">Actions</th></tr></thead><tbody>{items.map((entry)=><tr key={entry.id} className="border-b border-border-subtle last:border-0"><td className="px-md py-md text-body-sm font-semibold">{entry.name}</td><td className="px-md py-md text-body-sm">{entry.registrationNumber||(entry.managedProfile?'Not assigned':'Legacy biometric record')}</td><td className="px-md py-md text-body-sm">{entry.personType==='faculty' ? (entry.specialization||'Not specified') : <>{entry.currentSemester ? `Semester ${entry.currentSemester}` : 'Not currently active'}{entry.batchNumber&&<span className="block text-caption">Batch {entry.batchNumber} · {entry.enrollmentYear}–{entry.expectedCompletionYear}</span>}</>}</td><td className="px-md py-md text-body-sm">{entry.departmentName}<span className="block text-caption text-on-surface-muted">{entry.departmentCode}</span></td><td className="px-md py-md text-body-sm">{entry.biometricEnrolled?'Enrolled':'Awaiting enrollment'}</td><td className="px-md py-md"><div className="flex gap-xs"><button type="button" disabled={!entry.managedProfile} onClick={()=>setEditing({...entry})} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-sm disabled:opacity-40"><Pencil className="h-4 w-4" aria-hidden="true"/>Edit</button><button type="button" onClick={()=>{setDeletion(entry);setReason('');setMessage(null);}} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-sm text-status-error"><Trash2 className="h-4 w-4" aria-hidden="true"/>Delete</button></div></td></tr>)}</tbody></table></div>}</LatestItems>}
    </section>
    {message && <StatusBanner type={message.type} message={message.text}/>}

    {editing && <section role="dialog" aria-modal="true" aria-labelledby="edit-person-title" className="flat-card border-primary p-lg"><h2 id="edit-person-title" className="text-headline-md">Edit {editing.personType === 'faculty' ? 'faculty' : 'student'} profile</h2><form onSubmit={saveEdit} className="mt-md grid gap-md sm:grid-cols-2">
      <label className="text-label-md">Full name *<input required value={editing.name||''} onChange={(e)=>setEditing({...editing,name:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>
      <label className="text-label-md">{editing.personType==='faculty'?'Teacher ID':'Registration number'} *<input required value={editing.registrationNumber||''} onChange={(e)=>setEditing({...editing,registrationNumber:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>
      {organizationWide ? <label className="text-label-md">Department *<select required value={editing.departmentId||''} onChange={(e)=>setEditing({...editing,departmentId:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md">{departments.map((department)=><option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label> : <input type="hidden" value={editing.departmentId||''} readOnly/>}
      {editing.personType==='student' ? <><label className="text-label-md">Batch *<input required value={editing.batchNumber||''} onChange={(e)=>setEditing({...editing,batchNumber:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label><label className="text-label-md">Enrollment year *<input required type="number" min="2000" max="2100" value={editing.enrollmentYear||''} onChange={(e)=>setEditing({...editing,enrollmentYear:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label><label className="text-label-md">Intake term<select value={editing.intakeTerm||'fall'} onChange={(e)=>setEditing({...editing,intakeTerm:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"><option value="fall">Fall</option><option value="spring">Spring</option></select></label><p className="text-body-sm text-on-surface-muted self-end">Expected completion: {editing.enrollmentYear ? Number(editing.enrollmentYear)+4 : '—'} (calculated by system)</p></> : <label className="text-label-md">Specialization *<input required value={editing.specialization||''} onChange={(e)=>setEditing({...editing,specialization:e.target.value})} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label>}
      <div className="sm:col-span-2 flex gap-sm"><button disabled={busy} className="btn-primary min-h-[44px] rounded-md px-lg">Save changes</button><button type="button" onClick={()=>setEditing(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div>
    </form></section>}

    {deletion && <section role="alertdialog" aria-modal="true" aria-labelledby="delete-person-title" className="flat-card space-y-md border-status-error-border p-lg"><div><h2 id="delete-person-title" className="text-headline-md">Delete {deletion.name}</h2><p className="text-body-sm text-on-surface-muted">This audited action removes active biometric data first, then archives the directory profile. Faculty with active course offerings must be reassigned before deletion.</p></div><label className="block text-label-md">Deletion reason *<textarea value={reason} onChange={(e)=>setReason(e.target.value)} maxLength="500" className="input-flat mt-xs min-h-[88px] w-full rounded-md p-md"/></label><div className="flex gap-sm"><button type="button" disabled={busy||reason.trim().length<5} onClick={confirmDelete} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-40">Delete profile</button><button type="button" onClick={()=>setDeletion(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
  </div>;
}
