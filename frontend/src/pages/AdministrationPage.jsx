import React, { useEffect, useState } from 'react';
import { useStickyState } from '../hooks/useStickyState.js';
import { Building2, ChevronDown, Loader2, ShieldCheck, Users } from 'lucide-react';
import StatusBanner from '../components/StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import OrganizationDirectory from '../components/OrganizationDirectory.jsx';
import ExternalTimetableDirectory from '../components/ExternalTimetableDirectory.jsx';
import AcademicAdministration from '../components/AcademicAdministration.jsx';
import CameraAdministration from '../components/CameraAdministration.jsx';
import OrganizationDepartmentDirectory from '../components/OrganizationDepartmentDirectory.jsx';
import CredentialPasswordField from '../components/CredentialPasswordField.jsx';
import SignupApprovalQueue from '../components/SignupApprovalQueue.jsx';
import AcademicCorrectionQueue from '../components/AcademicCorrectionQueue.jsx';
import InvoiceAdministration from '../components/InvoiceAdministration.jsx';
import OrganizationBilling from '../components/OrganizationBilling.jsx';

const emptyAccount = { name: '', email: '', password: '' };

function Field({ id, label, type = 'text', value, onChange, autoComplete, minLength, ariaDescribedBy, invalid }) {
  if (type === 'password') return <CredentialPasswordField id={id} label={label} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} minLength={minLength} ariaDescribedBy={ariaDescribedBy} invalid={invalid} />;
  return <div className="space-y-xs"><label htmlFor={id} className="block text-label-md text-on-surface">{label}</label>
    <input id={id} type={type} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete}
      className="w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md" required /></div>;
}

function ProvisionForm({ kind, onCreated }) {
  const organization = kind === 'organization';
  const [scope, setScope] = useStickyState(organization ? { organizationName: '', organizationSlug: '' } : { departmentName: '', departmentCode: '' }, `provision-scope-${kind}`);
  const [account, setAccount] = useStickyState(emptyAccount, `provision-account-${kind}`);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [state, setState] = useState({ pending: false, error: '', success: '' });
  const submit = async (event) => {
    event.preventDefault();
    if (account.password !== confirmPassword) {
      setPasswordError('Passwords do not match. Re-enter the confirmation password.');
      return;
    }
    setPasswordError('');
    setState({ pending: true, error: '', success: '' });
    try {
      const result = organization ? await managementApi.createOrganization({ ...scope, ...account }) : await managementApi.createDepartment({ ...scope, ...account });
      setState({ pending: false, error: '', success: `${result.administrator.name} was provisioned as ${organization ? 'organization admin' : 'department admin'}.` });
      setScope(organization ? { organizationName: '', organizationSlug: '' } : { departmentName: '', departmentCode: '' });
      setAccount(emptyAccount);
      setConfirmPassword('');
      onCreated?.();
    } catch (error) { setState({ pending: false, error: error.message, success: '' }); }
  };
  return <form onSubmit={submit} className="flat-card p-lg space-y-md">
    <div><h2 className="text-headline-md text-on-surface">{organization ? 'Add organization' : 'Add department'}</h2>
      <p className="text-body-sm text-on-surface-muted mt-xs">{organization ? 'Create one tenant and its first organization administrator.' : 'Create a department and assign its administrator.'}</p></div>
    {state.error && <StatusBanner type="error" message={state.error} />}{state.success && <StatusBanner type="success" message={state.success} />}
    <div className="grid gap-md sm:grid-cols-2">
      {organization ? <><Field id="organization-name" label="Organization name" value={scope.organizationName} onChange={(value) => setScope((old) => ({ ...old, organizationName: value }))} />
        <Field id="organization-slug" label="Organization slug" value={scope.organizationSlug} onChange={(value) => setScope((old) => ({ ...old, organizationSlug: value.toLowerCase() }))} /></>
        : <><Field id="department-name" label="Department name" value={scope.departmentName} onChange={(value) => setScope((old) => ({ ...old, departmentName: value }))} />
        <Field id="department-code" label="Department code" value={scope.departmentCode} onChange={(value) => setScope((old) => ({ ...old, departmentCode: value.toUpperCase() }))} /></>}
    </div>
    <div className="border-t border-border-subtle pt-md"><h3 className="text-label-md text-on-surface mb-md">Administrator credentials</h3>
      <div className="grid gap-md sm:grid-cols-2"><Field id={`${kind}-admin-name`} label="Full name" value={account.name} onChange={(value) => setAccount((old) => ({ ...old, name: value }))} autoComplete="off" />
        <Field id={`${kind}-admin-email`} label="Email address" type="email" value={account.email} onChange={(value) => setAccount((old) => ({ ...old, email: value }))} autoComplete="off" />
        <Field id={`${kind}-admin-password`} label="Initial password (12+ characters)" type="password" value={account.password} onChange={(value) => { setAccount((old) => ({ ...old, password: value })); setPasswordError(''); }} autoComplete="new-password" minLength={12} />
        <div><Field id={`${kind}-admin-confirm-password`} label="Confirm password" type="password" value={confirmPassword} onChange={(value) => { setConfirmPassword(value); setPasswordError(''); }} autoComplete="new-password" minLength={12} ariaDescribedBy={passwordError ? `${kind}-admin-confirm-password-error` : undefined} invalid={Boolean(passwordError)} />
          {passwordError && <p id={`${kind}-admin-confirm-password-error`} role="alert" className="mt-xs text-body-sm text-status-error">{passwordError}</p>}</div></div></div>
    <button type="submit" disabled={state.pending} className="btn-primary min-h-[44px] px-lg rounded-lg inline-flex items-center gap-sm disabled:opacity-50">
      {state.pending && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}{state.pending ? 'Provisioning…' : organization ? 'Create organization admin' : 'Create department admin'}</button>
  </form>;
}

export default function AdministrationPage() {
  const [context, setContext] = useState(null); const [error, setError] = useState('');
  const [directoryVersion, setDirectoryVersion] = useState(0);
  const [departmentDirectoryVersion, setDepartmentDirectoryVersion] = useState(0);
  const [departmentsExpanded, setDepartmentsExpanded] = useStickyState(false, 'department-admin-expanded');
  useEffect(() => { managementApi.context().then(setContext).catch((cause) => setError(cause.message)); }, []);
  if (error) return <StatusBanner type="error" message={error} />;
  if (!context) return <p role="status" className="text-body-sm text-on-surface-muted">Loading administration access…</p>;
  const isSuperAdmin = context.user.role === 'super_admin';
  const isOrgAdmin = context.memberships.some((membership) => ['owner', 'org_admin'].includes(membership.role));
  const isDepartmentAdmin = context.memberships.some((membership) => membership.role === 'department_admin');
  const attendanceEnabled = context.memberships.some((membership) => ['owner', 'org_admin', 'department_admin'].includes(membership.role) && membership.attendanceEnabled);
  const cameraEnabled = context.memberships.some((membership) => ['owner', 'org_admin', 'department_admin'].includes(membership.role) && (membership.securityEnabled || membership.attendanceEnabled));
  const departmentOnly = isDepartmentAdmin && !isOrgAdmin;
  return <div className="max-w-5xl mx-auto space-y-lg"><header className="flex items-start gap-md">
    <div className="w-11 h-11 rounded-lg bg-primary-subtle grid place-items-center"><ShieldCheck className="w-5 h-5 text-primary" aria-hidden="true" /></div>
    <div><h1 className="text-headline-lg text-on-surface">{departmentOnly ? 'Academic setup' : 'Administration'}</h1><p className="text-body-sm text-on-surface-muted mt-xs">{departmentOnly ? 'Manage teachers, rooms, semesters, courses and the weekly timetable for your assigned department.' : 'Provisioned accounts only. Access is enforced by the authentication service.'}</p>{!isSuperAdmin && context.memberships[0] && <p className="ledger-annotation">Scope: <strong>{context.memberships[0].organizationName || 'your institution'}</strong> · {departmentOnly ? 'assigned department only' : 'all departments'}</p>}</div></header>
    {/* A19: the role's review queue comes before setup tools. */}
    {(isOrgAdmin || isDepartmentAdmin) && attendanceEnabled && <AcademicCorrectionQueue />}
    {isSuperAdmin && <><SignupApprovalQueue onReviewed={() => setDirectoryVersion((value) => value + 1)} /><ProvisionForm kind="organization" onCreated={() => setDirectoryVersion((value) => value + 1)} /><OrganizationDirectory refreshKey={directoryVersion} /><InvoiceAdministration /><ExternalTimetableDirectory /></>}{isOrgAdmin && <section className="space-y-md" aria-labelledby="department-administration-title">
      <button type="button" onClick={() => setDepartmentsExpanded((current) => !current)} aria-expanded={departmentsExpanded} aria-controls="department-administration-content" className="flat-card flex w-full items-start justify-between gap-md p-lg text-left transition-colors hover:border-primary hover:bg-surface-hover">
        <span className="flex items-start gap-md"><Building2 className="mt-xs h-5 w-5 shrink-0 text-primary" aria-hidden="true" /><span><span id="department-administration-title" className="block text-headline-md text-on-surface">Enroll department</span><span className="mt-xs block text-body-sm text-on-surface-muted">Open the department details form and manage enrolled departments.</span></span></span>
        <ChevronDown className={`h-5 w-5 shrink-0 text-on-surface-muted transition-transform ${departmentsExpanded ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {departmentsExpanded && <div id="department-administration-content" className="space-y-md"><ProvisionForm kind="department" onCreated={() => setDepartmentDirectoryVersion((value) => value + 1)} /><OrganizationDepartmentDirectory refreshKey={departmentDirectoryVersion} /></div>}
    </section>}
    {isOrgAdmin && !isSuperAdmin && <OrganizationBilling />}
    {(isOrgAdmin || isDepartmentAdmin) && <>{attendanceEnabled ? <AcademicAdministration /> : <div className="flat-card p-lg"><h2 className="text-headline-md">Academic setup is not active</h2><p className="text-body-sm text-on-surface-muted mt-xs">Teacher, room, semester, course and timetable management require the Attendance Beta module. A platform administrator can activate it from the organization subscription controls.</p></div>}</>}
    {(isOrgAdmin || isDepartmentAdmin) && cameraEnabled && <CameraAdministration />}
    {!isSuperAdmin && !isOrgAdmin && !isDepartmentAdmin && <div className="flat-card p-lg"><Users className="w-5 h-5 text-on-surface-muted" aria-hidden="true" /><h2 className="text-headline-md mt-sm">Department access</h2><p className="text-body-sm text-on-surface-muted mt-xs">No academic administration permission is assigned.</p></div>}
  </div>;
}
