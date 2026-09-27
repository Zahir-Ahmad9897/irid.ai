import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Building2, CalendarDays, Loader2 } from 'lucide-react';
import StatusBanner from '../components/StatusBanner.jsx';

const fieldClass = 'input-flat min-h-[44px] w-full rounded-md px-md';

export default function SignupPage() {
  const navigate = useNavigate();
  const [type, setType] = useState('external_user');
  const [form, setForm] = useState({ name: '', email: 'zahir@gmail.com', password: '', confirmPassword: '', organizationName: '', organizationSlug: '' });
  const [status, setStatus] = useState({ pending: false, error: '' });
  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    if (form.password !== form.confirmPassword) return setStatus({ pending: false, error: 'Passwords do not match.' });
    setStatus({ pending: true, error: '' });
    try {
      const response = await fetch('/api/public/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, accountType: type }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error?.message || 'Account creation failed.');
      navigate('/login', { replace: true, state: { signupEmail: form.email, signupComplete: true } });
    } catch (error) { setStatus({ pending: false, error: error.message }); }
  };
  return <main className="auth-shell min-h-screen px-md py-xl">
    <div className="mx-auto w-full max-w-2xl space-y-lg">
      <header className="text-center"><h1 className="text-headline-lg text-primary">Create your irid.ai account</h1><p className="mt-xs text-body-sm text-on-surface-muted">Choose institution access or the standalone timetable product.</p></header>
      <div className="grid gap-sm sm:grid-cols-2" role="radiogroup" aria-label="Account type">
        {[['external_user','Timetable user',CalendarDays,'Manual timetable workspace only.'],['org_admin','Organization admin',Building2,'Institution data, academics, and timetable tools.']].map(([value,label,Icon,help]) => <button key={value} type="button" role="radio" aria-checked={type === value} onClick={() => setType(value)} className={`flat-card min-h-[96px] p-md text-left ${type === value ? 'border-primary ring-2 ring-primary/20' : ''}`}><span className="flex items-center gap-sm font-semibold"><Icon className="h-5 w-5 text-primary" />{label}</span><span className="mt-xs block text-caption text-on-surface-muted">{help}</span></button>)}
      </div>
      <form onSubmit={submit} className="flat-card space-y-md p-lg">
        {status.error && <StatusBanner type="error" message={status.error} />}
        <label className="block space-y-xs text-label-md"><span>Name</span><input name="name" value={form.name} onChange={change} className={fieldClass} required maxLength="120" /></label>
        <label className="block space-y-xs text-label-md"><span>Email</span><input name="email" type="email" value={form.email} onChange={change} className={fieldClass} required /></label>
        {type === 'org_admin' && <div className="grid gap-md sm:grid-cols-2"><label className="block space-y-xs text-label-md"><span>Organization name</span><input name="organizationName" value={form.organizationName} onChange={change} className={fieldClass} required /></label><label className="block space-y-xs text-label-md"><span>Organization slug</span><input name="organizationSlug" value={form.organizationSlug} onChange={change} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className={fieldClass} placeholder="uet-mardan" required /></label></div>}
        <div className="grid gap-md sm:grid-cols-2"><label className="block space-y-xs text-label-md"><span>Password</span><input name="password" type="password" value={form.password} onChange={change} minLength="12" className={fieldClass} required /></label><label className="block space-y-xs text-label-md"><span>Confirm password</span><input name="confirmPassword" type="password" value={form.confirmPassword} onChange={change} minLength="12" className={fieldClass} required /></label></div>
        <button disabled={status.pending} className="btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-sm rounded-md px-lg">{status.pending && <Loader2 className="h-4 w-4 animate-spin" />}{status.pending ? 'Creating account…' : 'Create account'}</button>
        <p className="text-center text-body-sm text-on-surface-muted">Already registered? <Link className="text-primary underline" to="/login">Sign in</Link></p>
      </form>
    </div>
  </main>;
}
