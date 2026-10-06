import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Building2, CalendarDays, Loader2, ShieldCheck } from 'lucide-react';
import StatusBanner from '../components/StatusBanner.jsx';

const fieldClass = 'input-flat min-h-[44px] w-full rounded-md px-md';

export default function SignupPage() {
  const navigate = useNavigate();
  const [type, setType] = useState('external_user');
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '', organizationName: '', organizationSlug: '' });
  const [status, setStatus] = useState({ pending: false, error: '' });
  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    if (form.password !== form.confirmPassword) return setStatus({ pending: false, error: 'Passwords do not match.' });
    setStatus({ pending: true, error: '' });
    try {
      const response = await fetch('/api/public/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, accountType: type }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error?.message || 'Account request failed.');
      navigate('/login', { replace: true, state: { signupEmail: form.email, signupPending: true } });
    } catch (error) { setStatus({ pending: false, error: error.message }); }
  };
  return <div className="auth-shell px-md py-xxl">
    <div className="auth-card mx-auto w-full max-w-2xl rounded-2xl border border-border-subtle p-lg shadow-level-3 sm:p-xl">
      <header className="mb-lg text-center"><span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-xl bg-primary-soft text-primary"><ShieldCheck className="h-7 w-7"/></span><h1 className="mt-md text-headline-lg">Create an account request</h1><p className="mx-auto mt-xs max-w-lg text-body-sm text-on-surface-muted">Choose an account type and provide your details. Access begins after owner review and subscription activation.</p></header>
      <div className="space-y-lg">
        <div className="grid gap-sm sm:grid-cols-2" role="radiogroup" aria-label="Account type">
          {[['external_user','Timetable user',CalendarDays,'Manual timetable workspace only.'],['org_admin','Organization admin',Building2,'Institution modules selected by the owner.']].map(([value,label,Icon,help]) => <button key={value} type="button" role="radio" aria-checked={type === value} onClick={() => setType(value)} className={`flat-card min-h-[104px] p-md text-left ${type === value ? 'border-primary ring-2 ring-primary/20' : ''}`}><span className="flex items-center gap-sm font-semibold"><Icon className="h-5 w-5 text-primary" />{label}</span><span className="mt-xs block text-caption text-on-surface-muted">{help}</span></button>)}
        </div>
        <form onSubmit={submit} className="space-y-md">
          {status.error && <StatusBanner type="error" message={status.error} />}
          <label className="block space-y-xs text-label-md"><span>Full name</span><input name="name" autoComplete="name" value={form.name} onChange={change} className={fieldClass} required maxLength="120" /></label>
          <label className="block space-y-xs text-label-md"><span>Work email</span><input name="email" type="email" autoComplete="email" value={form.email} onChange={change} className={fieldClass} required /></label>
          {type === 'org_admin' && <div className="grid gap-md sm:grid-cols-2"><label className="block space-y-xs text-label-md"><span>Organization name</span><input name="organizationName" value={form.organizationName} onChange={change} className={fieldClass} required /></label><label className="block space-y-xs text-label-md"><span>Organization slug</span><input name="organizationSlug" value={form.organizationSlug} onChange={change} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className={fieldClass} placeholder="uet-mardan" required /></label></div>}
          <div className="grid gap-md sm:grid-cols-2"><label className="block space-y-xs text-label-md"><span>Password</span><input name="password" type="password" autoComplete="new-password" value={form.password} onChange={change} minLength="12" className={fieldClass} required /><span className="block text-caption font-normal text-on-surface-muted">At least 12 characters.</span></label><label className="block space-y-xs text-label-md"><span>Confirm password</span><input name="confirmPassword" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={change} minLength="12" className={fieldClass} required /></label></div>
          <div className="rounded-md border border-border-subtle bg-surface-base p-sm text-caption text-on-surface-muted">Submitting creates a pending request. You cannot sign in until the platform owner approves it and activates your subscription.</div>
          <button disabled={status.pending} className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-sm rounded-md px-lg">{status.pending && <Loader2 className="h-4 w-4 animate-spin" />}{status.pending ? 'Submitting request…' : 'Submit access request'}</button>
          <p className="text-center text-body-sm text-on-surface-muted">Already approved? <Link className="text-primary underline" to="/login">Sign in</Link></p>
        </form>
      </div>
    </div>
  </div>;
}
