import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Trash2, ScrollText, GraduationCap, Briefcase, Search } from 'lucide-react';
import { fetchTenantIdentities, deleteTenantIdentity } from '../api.js';
import { ConfirmModal, SkeletonCard, useToast } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import DepartmentEnrollmentDirectory from '../components/DepartmentEnrollmentDirectory.jsx';

export default function EntitiesPage() {
  const { role } = useAuth();
  if (role === 'department_admin') return <DepartmentEnrollmentDirectory />;
  return <OrganizationIdentityManagement />;
}

function OrganizationIdentityManagement() {
  const toast = useToast();
  const [identities, setIdentities] = useState([]);
  const [auditLog, setAuditLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState(null); // identity pending deletion
  const [deleting, setDeleting] = useState(false);
  const [directoryType, setDirectoryType] = useState('student');
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState('');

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
      const data = await fetchTenantIdentities();
      setIdentities(data.identities || []);
      setAuditLog(data.deletions || []);
    } catch (err) {
      setLoadError(err.message || 'Student records could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    try {
      await deleteTenantIdentity(target.id);
      const data = await fetchTenantIdentities();
      setIdentities(data.identities || []);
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
      <header className="flex flex-col gap-md border-b border-border-subtle pb-lg sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">People / Directory</p>
          <h1 className="text-headline-lg text-on-surface">Students</h1>
          <p className="mt-xs text-body-sm text-on-surface-variant">Find enrolled students and faculty in your organization.</p>
        </div>
        <Link to="/enroll" className="btn-primary inline-flex min-h-[44px] items-center justify-center gap-sm rounded-lg px-md text-body-sm">
          <GraduationCap className="h-4 w-4" aria-hidden="true" /> Enroll student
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
              className={`flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md text-body-sm font-medium transition-colors ${directoryType === id ? 'bg-primary text-white' : 'text-on-surface-variant hover:bg-primary-soft'}`}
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
          {query ? 'No matching records. Try another name or registration number.' : 'No enrolled records yet. Use Enroll student to add the first identity.'}
        </div>
      ) : (
        <ul className="flat-card divide-y divide-border-subtle overflow-hidden">
          {selectedIdentities.map((identity) => (
            <li key={identity.id || identity.name} className="flex items-center justify-between gap-md px-md py-sm">
              <div className="min-w-0">
                <p className="text-body-sm font-medium text-on-surface truncate">{identity.name}</p>
                <p className="text-caption text-on-surface-muted">{identity.registration_number || identity.person_type || 'Biometric identity'}{identity.department ? ` · ${identity.department}` : ''}</p>
              </div>
              <button
                type="button"
                onClick={() => setTarget(identity)}
                className="shrink-0 inline-flex items-center gap-xs min-h-[40px] px-md py-2 rounded-lg text-body-sm font-medium text-status-error border border-status-error-border hover:bg-status-error-bg transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Audit log (read-only) */}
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
        <ul className="flat-card divide-y divide-border-subtle overflow-hidden">
          {auditLog.map((entry) => (
            <li key={entry.id} className="px-md py-sm">
              <p className="text-body-sm text-on-surface">
                Identity <span className="font-medium text-status-error">{entry.target}</span> was intentionally deleted by an organization administrator.
              </p>
              <p className="text-caption text-on-surface-muted">{new Date(entry.timestamp).toLocaleString()}</p>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={confirmDelete}
        busy={deleting}
        title="Delete identity"
        message={`Are you sure this deletion is intentional? "${target?.name}" will be removed from your organization’s recognition gallery. The action is audited and cannot be undone.`}
      />
    </div>
  );
}
