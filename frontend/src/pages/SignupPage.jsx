import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import StatusBanner from '../components/StatusBanner.jsx';
import { Button, Field } from '../components/ledger.jsx';

const ACCOUNT_TYPES = [
  ['external_user', 'Timetable user', 'Manual timetable workspace only.'],
  ['org_admin', 'Organization admin', 'Institution modules selected by the platform owner.'],
];

// A03: the account type and the approval terms read as one first decision,
// using a native radio group, before the details form.
export default function SignupPage() {
  const navigate = useNavigate();
  const [type, setType] = useState('external_user');
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '', organizationName: '', organizationSlug: '' });
  const [status, setStatus] = useState({ pending: false, error: '' });
  const [checked, setChecked] = useState(false);
  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  const mismatch = checked && form.confirmPassword && form.password !== form.confirmPassword ? 'This does not match the password above.' : null;
  const submit = async (event) => {
    event.preventDefault(); setChecked(true);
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
    <div className="auth-card auth-sheet mx-auto w-full max-w-2xl">
      <header className="auth-sheet-header">
        <p className="auth-kicker">Access request</p>
        <h1>Create an account request</h1>
        <p>Choose an account type, then add your details. Access begins after review.</p>
      </header>
      <form onSubmit={submit} className="auth-form">
        <fieldset className="auth-choice">
          <legend className="auth-section-title">Step 1 · Account type</legend>
          {ACCOUNT_TYPES.map(([value, label, help]) => (
            <label key={value} className="auth-choice-option" data-checked={type === value}>
              <input type="radio" name="accountType" value={value} checked={type === value} onChange={() => setType(value)} />
              <span><span className="auth-step-label">{label}</span><span className="auth-meta block">{help}</span></span>
            </label>
          ))}
          <p className="ledger-annotation">Submitting creates a pending request. You cannot sign in until the platform owner approves it and activates your subscription.</p>
        </fieldset>
        <fieldset className="auth-form-fields">
          <legend className="auth-section-title">Step 2 · Your details</legend>
          {status.error && <StatusBanner type="error" message={status.error} />}
          <Field name="name" label="Full name" autoComplete="name" value={form.name} onChange={change} required maxLength="120" />
          <Field name="email" type="email" label="Work email" autoComplete="email" value={form.email} onChange={change} required hint="Use your institution address if you have one." />
          {type === 'org_admin' && <div className="grid gap-md sm:grid-cols-2">
            <Field name="organizationName" label="Organization name" value={form.organizationName} onChange={change} required />
            <Field name="organizationSlug" label="Organization short name" value={form.organizationSlug} onChange={change} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required hint="Lowercase letters, numbers and hyphens, e.g. uet-mardan." />
          </div>}
          <div className="grid gap-md sm:grid-cols-2">
            <Field name="password" type="password" label="Password" autoComplete="new-password" value={form.password} onChange={change} minLength="12" required hint="At least 12 characters." />
            <Field name="confirmPassword" type="password" label="Confirm password" autoComplete="new-password" value={form.confirmPassword} onChange={change} onBlur={() => setChecked(true)} minLength="12" required error={mismatch} />
          </div>
          <Button type="submit" className="w-full" busy={status.pending}>{status.pending ? 'Submitting request…' : 'Submit access request'}</Button>
        </fieldset>
      </form>
      <footer className="auth-section auth-sheet-footer"><p>Already approved? <Link className="auth-link" to="/login">Sign in</Link></p></footer>
    </div>
  </div>;
}
