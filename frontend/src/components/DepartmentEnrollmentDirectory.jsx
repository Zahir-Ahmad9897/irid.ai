import React, { useEffect, useState } from 'react';
import { Briefcase, GraduationCap, Search, Trash2, UserCheck, Users } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { requestIdentityDeletion } from '../api.js';

export default function DepartmentEnrollmentDirectory() {
  const [query, setQuery] = useState('');
  const [directoryType, setDirectoryType] = useState('student');
  const [state, setState] = useState({ loading: true, error: '', enrollments: [], total: 0, filtered: 0 });
  const [deletion, setDeletion] = useState(null); const [reason, setReason] = useState(''); const [message, setMessage] = useState('');
  const requestDeletion = async () => { try { await requestIdentityDeletion(deletion.id, reason.trim()); setMessage(`Deletion request for ${deletion.name} is pending organization-admin approval.`); setDeletion(null); setReason(''); } catch (error) { setMessage(error.message); } };

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const data = await managementApi.listDepartmentEnrollments(query.trim(), directoryType);
        if (active) setState({ loading: false, error: '', enrollments: data.enrollments, total: data.totalEnrolled, filtered: data.filteredCount });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, enrollments: [], total: 0, filtered: 0 });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, directoryType]);

  return <div className="max-w-5xl animate-slide-up space-y-lg">
    <header className="flex items-start gap-md"><div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center">
      <Users className="w-5 h-5 text-primary" aria-hidden="true" /></div><div><h1 className="text-headline-lg text-on-surface">Department enrollments</h1>
      <p className="text-body-sm text-on-surface-muted">Explore student and faculty identities in your assigned department.</p></div></header>
    <div className="flat-card p-xs" role="tablist" aria-label="Department directory type"><div className="grid grid-cols-2 gap-xs">
      {[{id:'student',label:'Students',Icon:GraduationCap},{id:'faculty',label:'Faculty',Icon:Briefcase}].map(({id,label,Icon})=><button key={id} type="button" role="tab" aria-selected={directoryType===id} onClick={()=>{setDirectoryType(id);setQuery('');}} className={`flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md text-body-sm font-medium transition-colors ${directoryType===id?'bg-primary text-white':'text-on-surface-variant hover:bg-primary-soft'}`}><Icon className="w-4 h-4" aria-hidden="true"/>{label}</button>)}
    </div></div>
    <section className="flat-card p-lg" aria-label="Enrollment summary"><p className="text-label-md text-on-surface-muted">Total enrolled {directoryType==='faculty'?'faculty':'students'}</p>
      <p className="text-headline-lg text-primary mt-xs">{state.loading ? '—' : state.total}</p></section>
    <section className="flat-card overflow-hidden" aria-labelledby="enrollment-list-title">
      <div className="p-lg border-b border-border-subtle flex flex-col gap-md sm:flex-row sm:items-end sm:justify-between"><div>
        <h2 id="enrollment-list-title" className="text-headline-md text-on-surface">Enrolled {directoryType==='faculty'?'faculty':'students'}</h2>
        <p className="text-body-sm text-on-surface-muted mt-xs">{query && !state.loading ? `${state.filtered} matching record(s)` : directoryType==='faculty'?'Search by faculty name.':'Search by student name or registration number.'}</p></div>
        <div className="w-full sm:max-w-xs"><label htmlFor="department-enrollment-search" className="block text-label-md text-on-surface mb-xs">Search enrollments</label>
          <div className="relative"><Search className="absolute left-sm top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" aria-hidden="true" />
            <input id="department-enrollment-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)}
              className="w-full min-h-[44px] pl-xl pr-md py-sm rounded-md input-flat text-body-md" placeholder="Name or registration number" /></div></div></div>
      {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
      {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading enrollments…</p>
        : state.enrollments.length === 0 ? <div className="p-xl text-center"><UserCheck className="w-7 h-7 mx-auto text-on-surface-muted" aria-hidden="true" />
          <h3 className="text-label-md text-on-surface mt-sm">{query ? 'No matching enrollment' : 'No enrolled identities'}</h3>
          <p className="text-body-sm text-on-surface-muted mt-xs">{query ? 'Try another name or registration number.' : 'Identities enrolled for your assigned department will appear here.'}</p></div>
        : <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted">
          <th scope="col" className="px-lg py-sm">Identity</th><th scope="col" className="px-lg py-sm">Registration number</th><th scope="col" className="px-lg py-sm">Class</th><th scope="col" className="px-lg py-sm">Department</th><th scope="col" className="px-lg py-sm">Enrolled by</th><th scope="col" className="px-lg py-sm">Enrolled</th><th scope="col" className="px-lg py-sm">Action</th></tr></thead>
          <tbody>{state.enrollments.map((entry) => <tr key={entry.id} className="border-b border-border-subtle last:border-0">
            <td className="px-lg py-md text-body-sm font-semibold text-on-surface">{entry.name}</td><td className="px-lg py-md text-body-sm text-on-surface-variant">{entry.registrationNumber||'—'}</td><td className="px-lg py-md text-body-sm text-on-surface-variant">{entry.semesterName||'—'}{entry.batchNumber&&<span className="block text-caption">Batch {entry.batchNumber}</span>}</td>
            <td className="px-lg py-md"><p className="text-body-sm text-on-surface">{entry.departmentName}</p><p className="text-caption text-on-surface-muted">{entry.departmentCode}</p></td>
            <td className="px-lg py-md text-body-sm text-on-surface-variant">{entry.enrolledBy || 'Directory import'}</td>
            <td className="px-lg py-md text-body-sm text-on-surface-variant">{new Date(entry.createdAt).toLocaleDateString()}</td><td className="px-lg py-md"><button type="button" onClick={()=>{setDeletion(entry);setReason('');setMessage('');}} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-md text-status-error"><Trash2 className="h-4 w-4" aria-hidden="true"/>Request deletion</button></td></tr>)}</tbody></table></div>}
    </section>
    {message && <StatusBanner type={message.includes('pending')?'success':'error'} message={message}/>}
    {deletion && <section role="alertdialog" aria-modal="true" aria-labelledby="request-deletion-title" className="flat-card space-y-md border-status-error-border p-lg"><div><h2 id="request-deletion-title" className="text-headline-md">Request deletion of {deletion.name}</h2><p className="text-body-sm text-on-surface-muted">The identity remains active until an organization administrator approves this request.</p></div><label className="block text-label-md" htmlFor="deletion-reason">Reason</label><textarea id="deletion-reason" value={reason} onChange={(event)=>setReason(event.target.value)} maxLength="500" className="input-flat min-h-[88px] w-full rounded-md p-md"/><div className="flex gap-sm"><button type="button" disabled={reason.trim().length<5} onClick={requestDeletion} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-40">Submit request</button><button type="button" onClick={()=>setDeletion(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
  </div>;
}
