import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Trash2, ScrollText, GraduationCap, Briefcase, Search } from 'lucide-react';
import { fetchTenantIdentities, deleteTenantIdentity, reviewIdentityDeletion, deleteAllTenantIdentities } from '../api.js';
import { ConfirmModal, SkeletonCard, useToast } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import DepartmentEnrollmentDirectory from '../components/DepartmentEnrollmentDirectory.jsx';
import LatestItems from '../components/LatestItems.jsx';
import { managementApi } from '../management-api.js';
import { combineIdentityDirectory } from '../lib/identityDirectory.js';

export default function EntitiesPage() {
  const { role } = useAuth();
  return <>
    <DepartmentEnrollmentDirectory organizationWide={role !== 'department_admin'} />
    {role !== 'department_admin' && <OrganizationIdentityManagement governanceOnly />}
  </>;
}

function OrganizationIdentityManagement({ governanceOnly = false }) {
  const toast = useToast();
  const [identities, setIdentities] = useState([]);
  const [auditLog, setAuditLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState(null); // identity pending deletion
  const [deleting, setDeleting] = useState(false);
  const [directoryType, setDirectoryType] = useState('student');
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState('');
  const [requests, setRequests] = useState([]); const [review, setReview] = useState(null); const [reviewReason, setReviewReason] = useState('');
  const [purgeOpen, setPurgeOpen] = useState(false); const [purgeReason, setPurgeReason] = useState(''); const [purgeConfirmation, setPurgeConfirmation] = useState('');

  const students = identities.filter((identity) => identity.person_type !== 'faculty');
  const faculty = identities.filter((identity) => identity.person_type === 'faculty');
  const selectedIdentities = (directoryType === 'faculty' ? faculty : students).filter((identity) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    return [identity.name, identity.registration_number, identity.department]
      .some((value) => String(value || '').toLowerCase().includes(term));
  });

  const loadAll = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [data, catalog] = await Promise.all([fetchTenantIdentities(), managementApi.academicCatalog()]);
      setIdentities(combineIdentityDirectory(data.identities || [], catalog.teachers || []));
      setAuditLog(data.deletions || []);
      setRequests(data.deletion_requests || []);
    } catch (err) {
      setLoadError(err.message || 'Student records could not be loaded.');
    } finally {
      setLoading(false);
    }
  };
  const decideRequest = async (decision) => { try { await reviewIdentityDeletion(review.id, decision, reviewReason.trim()); setReview(null); setReviewReason(''); await loadAll(); toast.success(`Deletion request ${decision}.`); } catch (error) { toast.error(error.message); } };
  const purgeAll = async () => { setDeleting(true); try { const result=await deleteAllTenantIdentities(purgeReason.trim(),purgeConfirmation); setPurgeOpen(false); setPurgeReason(''); setPurgeConfirmation(''); await loadAll(); toast.success(`Removed ${result.deleted_records} biometric enrollment record(s).`); } catch(error){toast.error(error.message);} finally{setDeleting(false);} };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    try {
      await deleteTenantIdentity(target.id);
      const [data, catalog] = await Promise.all([fetchTenantIdentities(), managementApi.academicCatalog()]);
      setIdentities(combineIdentityDirectory(data.identities || [], catalog.teachers || []));
      setAuditLog(data.deletions || []);
      toast.success(`Deleted identity "${target.name}".`);
    } catch (err) {
      toast.error(err.message || 'Failed to delete identity.');
    } finally {
      setDeleting(false);
      setTarget(null);
    }
  };

  return (
    <div className="max-w-4xl animate-slide-up">
      {!governanceOnly && <>
      <header className="flex flex-col gap-md border-b border-border-subtle pb-lg sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">People / Directory</p>
          <h1 className="text-headline-lg text-on-surface">Students &amp; faculty</h1>
          <p className="mt-xs text-body-sm text-on-surface-variant">Find enrolled students and faculty in your organization.</p>
        </div>
        <Link to="/enroll" className="btn-primary inline-flex min-h-[44px] items-center justify-center gap-sm rounded-lg px-md text-body-sm">
          <GraduationCap className="h-4 w-4" aria-hidden="true" /> Enroll identity
        </Link>
      </header>

      <div className="flat-card p-xs mb-md" role="tablist" aria-label="Directory type">
        <div className="grid grid-cols-2 gap-xs">
          {[
            { id: 'student', label: 'Students', count: students.length, Icon: GraduationCap },
            { id: 'faculty', label: 'Faculty', count: faculty.length, Icon: Briefcase },
          ].map(({ id, label, count, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={directoryType === id}
              onClick={() => { setDirectoryType(id); setQuery(''); }}
              className={`flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md text-body-sm font-medium transition-colors ${directoryType === id ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-primary-soft'}`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
              <span className={`rounded-full px-2 py-0.5 text-caption ${directoryType === id ? 'bg-white/20 text-white' : 'bg-surface-hover text-on-surface'}`}>{count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mb-md">
        <label htmlFor="directory-search" className="text-caption font-medium text-on-surface">Search {directoryType === 'faculty' ? 'faculty' : 'students'}</label>
        <div className="relative mt-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-muted" aria-hidden="true" />
          <input
            id="directory-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={directoryType === 'faculty' ? 'Search by name or department' : 'Search by name, registration number, or department'}
            className="input-flat min-h-[44px] w-full rounded-md py-sm pl-10 pr-md text-body-md"
          />
        </div>
        {/* A29: the current search scope stays visible next to the results. */}
        {!loading && <p role="status" className="mt-xs flex flex-wrap items-center gap-sm text-caption text-on-surface-muted">
          <span>Showing {selectedIdentities.length} of {(directoryType === 'faculty' ? faculty : students).length} {directoryType === 'faculty' ? 'faculty' : 'students'}{query.trim() ? <> matching “{query.trim()}”</> : ''}.</span>
          {query.trim() && <button type="button" onClick={() => setQuery('')} className="min-h-[32px] rounded-md px-xs text-primary underline">Clear search</button>}
        </p>}
      </div>

      {loadError && <div role="alert" className="mb-md rounded-lg border border-status-error-border bg-status-error-bg p-md text-body-sm">
        <p className="font-medium text-status-error">Could not load the directory.</p>
        <p className="mt-xs text-on-surface-variant">{loadError}</p>
        <button type="button" onClick={loadAll} className="mt-sm min-h-[40px] rounded-md border border-border-subtle bg-surface-elevated px-md font-medium">Try again</button>
      </div>}

      {/* Identity list */}
      {loading ? (
        <div className="space-y-sm">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : loadError ? null : selectedIdentities.length === 0 ? (
        <div className="flat-card p-lg text-center text-body-sm text-on-surface-muted">
          {query
            ? 'No matching records. Try another name or registration number.'
            : directoryType === 'faculty'
              ? 'No faculty records yet. Register faculty in Academic administration or use Enroll identity to add biometric enrollment.'
              : 'No enrolled students yet. Use Enroll identity to add the first student.'}
        </div>
      ) : (
        <LatestItems items={selectedIdentities} noun={directoryType === 'faculty' ? 'faculty members' : 'students'} className="pt-md">
          {(visibleIdentities) => <ul className="flat-card divide-y divide-border-subtle overflow-hidden">
          {visibleIdentities.map((identity) => (
            <li key={identity.id || identity.name} className="flex items-center justify-between gap-md px-md py-sm">
              <div className="min-w-0">
                <p className="text-body-sm font-medium text-on-surface truncate">{identity.name}</p>
                <p className="text-caption text-on-surface-muted">{identity.registration_number || identity.department_code || identity.person_type || 'Identity'}{identity.department ? ` · ${identity.department}` : ''}</p>
                {identity.person_type === 'faculty' && <p className={`mt-xs text-caption font-medium ${identity.biometric_enrolled ? 'text-status-success' : 'text-status-warning'}`}>{identity.biometric_enrolled ? 'Biometric enrollment complete' : 'Registered faculty · biometric enrollment pending'}</p>}
              </div>
              {identity.biometric_enrolled && <button
                type="button"
                onClick={() => setTarget(identity)}
                className="shrink-0 inline-flex items-center gap-xs min-h-[40px] px-md py-2 rounded-lg text-body-sm font-medium text-status-error border border-status-error-border hover:bg-status-error-bg transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>}
            </li>
          ))}
        </ul>}
        </LatestItems>
      )}

      </>}
      {/* Audit log (read-only) */}
      <section className="mt-xl space-y-md" aria-labelledby="pending-deletions-title"><div><h2 id="pending-deletions-title" className="text-headline-md">Pending deletion requests</h2><p className="text-body-sm text-on-surface-muted">Department requests require your review before biometric data is removed.</p></div>{!requests.filter((item)=>item.status==='pending').length?<p className="flat-card p-md text-body-sm text-on-surface-muted">No pending requests.</p>:<LatestItems items={requests.filter((item)=>item.status==='pending')} noun="deletion requests">{visible => <ul className="flat-card divide-y divide-border-subtle">{visible.map((item)=><li key={item.id} className="flex flex-wrap items-center justify-between gap-md p-md"><div><p className="font-semibold">{item.name}</p><p className="text-body-sm text-on-surface-muted">{item.reason}</p></div><button type="button" onClick={()=>{setReview(item);setReviewReason('');}} className="btn-primary min-h-[40px] rounded-md px-md">Review</button></li>)}</ul>}</LatestItems>}</section>
      <div className="flex items-center gap-md mt-xl mb-md">
        <div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center">
          <ScrollText className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h2 className="text-headline-md text-on-surface">Deletion Audit Log</h2>
          <p className="text-body-sm text-on-surface-variant">Read-only record — cannot be edited or cleared.</p>
        </div>
      </div>

      {loading ? (
        <SkeletonCard />
      ) : loadError ? null : auditLog.length === 0 ? (
        <div className="flat-card p-lg text-center text-body-sm text-on-surface-muted">No deletions recorded.</div>
      ) : (
        <LatestItems items={auditLog} noun="audit entries">{visible => <ul className="flat-card divide-y divide-border-subtle overflow-hidden">
          {visible.map((entry) => (
            <li key={entry.id} className="px-md py-sm">
              <p className="text-body-sm text-on-surface">
                Identity <span className="font-medium text-status-error">{entry.target}</span> was intentionally deleted by an organization administrator.
              </p>
              <p className="text-caption text-on-surface-muted">{new Date(entry.timestamp).toLocaleString()}</p>
            </li>
          ))}
        </ul>}</LatestItems>
      )}

      <ConfirmModal
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={confirmDelete}
        busy={deleting}
        title="Delete identity"
        message={`Are you sure this deletion is intentional? "${target?.name}" will be removed from your organization’s recognition gallery. The action is audited and cannot be undone.`}
      />
      {review&&<section role="alertdialog" aria-modal="true" className="mt-lg flat-card space-y-md p-lg"><h2 className="text-headline-md">Review deletion: {review.name}</h2><p className="text-body-sm">Requested because: {review.reason}</p><textarea aria-label="Review reason" value={reviewReason} onChange={(event)=>setReviewReason(event.target.value)} className="input-flat min-h-[80px] w-full rounded-md p-md" placeholder="Record why you approve or reject"/><div className="flex gap-sm"><button type="button" disabled={reviewReason.trim().length<3} onClick={()=>decideRequest('approved')} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-40">Approve deletion</button><button type="button" disabled={reviewReason.trim().length<3} onClick={()=>decideRequest('rejected')} className="btn-secondary min-h-[44px] rounded-md px-lg">Reject</button><button type="button" onClick={()=>setReview(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
      <section className="mt-xl rounded-md border border-status-error-border p-lg"><h2 className="text-headline-md text-status-error">Biometric reset</h2><p className="mt-xs text-body-sm text-on-surface-muted">Remove every enrolled face from this organization while preserving student profiles, academic records, and the audit trail.</p>{!purgeOpen?<button type="button" onClick={()=>setPurgeOpen(true)} className="mt-md btn-secondary min-h-[44px] rounded-md px-lg text-status-error">Remove all enrolled faces</button>:<div className="mt-md space-y-md"><textarea aria-label="Reset reason" value={purgeReason} onChange={(event)=>setPurgeReason(event.target.value)} className="input-flat min-h-[72px] w-full rounded-md p-md" placeholder="Reason for biometric reset"/><label className="block text-label-md">Type DELETE ALL BIOMETRIC ENROLLMENTS<input value={purgeConfirmation} onChange={(event)=>setPurgeConfirmation(event.target.value)} className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md"/></label><div className="flex gap-sm"><button type="button" disabled={deleting||purgeReason.trim().length<5||purgeConfirmation!=='DELETE ALL BIOMETRIC ENROLLMENTS'} onClick={purgeAll} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-40">Confirm biometric reset</button><button type="button" onClick={()=>setPurgeOpen(false)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></div>}</section>
    </div>
  );
}
