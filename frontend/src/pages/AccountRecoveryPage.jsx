import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { authClient } from '../auth-client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { Button, Field } from '../components/ledger.jsx';

// A06-A09: each mode states its own purpose first; reset rules and mismatch
// feedback sit on the fields; the invitation shows its two steps and state.
const COPY = {
  request: ['Account recovery', 'Enter your account email. If it belongs to an approved account, we email you a link to choose a new password.'],
  reset: ['Account recovery', 'Choose a new password for your account. Your institution approval and role stay the same.'],
  verify: ['Email verification', 'We send a link that confirms this email address belongs to you. It does not change your password.'],
  invitation: ['Institution invitation', 'Join the institution that invited you. Your access starts after you accept.'],
};

export default function AccountRecoveryPage({ mode = 'request' }) {
  const location = useLocation();
  const { isAuthenticated } = useAuth();
  const [token] = useState(() => new URLSearchParams(location.search).get('token') || '');
  const [invitationId] = useState(() => new URLSearchParams(location.search).get('id') || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [complete, setComplete] = useState(false);
  const [touched, setTouched] = useState({ password: false, confirmation: false });
  const passwordError = mode === 'reset' && touched.password && password.length < 12 ? `Use at least 12 characters (${password.length} so far).` : null;
  const confirmationError = mode === 'reset' && touched.confirmation && confirmation !== password ? 'This does not match the new password.' : null;
  const title = { request: 'Recover your account', reset: 'Choose a new password', verify: 'Verify your email', invitation: 'Institution invitation' }[mode];
  const invalidReset = mode === 'reset' && (!token || new URLSearchParams(location.search).has('error'));
  const submit = async (event) => {
    event.preventDefault(); setFeedback(null);
    if (mode === 'reset' && (password.length < 12 || password !== confirmation)) {
      setTouched({ password: true, confirmation: true }); return;
    }
    setBusy(true);
    try {
      let result;
      if (mode === 'reset') result = await authClient.resetPassword({ token, newPassword: password });
      else if (mode === 'verify') result = await authClient.sendVerificationEmail({ email: email.trim(), callbackURL: `${window.location.origin}/login` });
      else if (mode === 'invitation') result = await authClient.organization.acceptInvitation({ invitationId });
      else result = await authClient.requestPasswordReset({ email: email.trim(), redirectTo: `${window.location.origin}/reset-password` });
      if (result.error) throw new Error('Account action failed');
      setPassword(''); setConfirmation(''); setComplete(true);
      if (mode === 'reset') window.history.replaceState(null, '', '/reset-password');
      setFeedback({ type: 'success', message: mode === 'reset' ? 'Password updated. Sign in with your new password.'
        : mode === 'invitation' ? 'Invitation accepted. Sign in again to refresh your institution access.'
          : 'If this address is eligible, you will receive an email with the next step. Check your inbox and spam folder.' });
    } catch {
      setFeedback({ type: 'error', message: mode === 'reset' ? 'This link could not be used. Request a new recovery email and try again.'
        : mode === 'invitation' ? 'The invitation could not be accepted. Verify your email and check that you signed in as the invited account, or ask for a new invitation.'
          : 'The request could not be completed. Please wait and try again.' });
    } finally { setBusy(false); }
  };
  const [kicker, purpose] = COPY[mode];
  const canSubmit = !complete && !invalidReset && (mode !== 'invitation' || (isAuthenticated && invitationId));
  return <div className="auth-shell px-md py-xxl"><section className="auth-card auth-sheet mx-auto w-full max-w-lg" aria-labelledby="account-action-title">
    <header className="auth-sheet-header">
      <p className="auth-kicker">{kicker}</p>
      <h1 id="account-action-title">{title}</h1>
      <p>{purpose}</p>
    </header>
    <div className="auth-form">
      {feedback && <StatusBanner {...feedback} />}
      {invalidReset && !complete && <p role="alert">This recovery link is missing or has expired. <Link className="auth-link" to="/forgot-password">Request a new link</Link>.</p>}
      {mode === 'invitation' && !invitationId && <p role="alert">This invitation link is incomplete. Ask your institution administrator for a new invitation.</p>}
      {mode === 'invitation' && invitationId && <ol className="auth-steps">
        <li data-state={isAuthenticated ? 'done' : 'current'}>
          <span className="auth-step-label">Step 1 · {isAuthenticated ? 'Signed in' : 'Sign in with the invited account'}</span>
          {!isAuthenticated && <Link to="/login" state={{ returnTo: `/accept-invitation?id=${encodeURIComponent(invitationId)}` }} className="ledger-button ledger-button--primary">Sign in to continue</Link>}
        </li>
        <li data-state={complete ? 'done' : isAuthenticated ? 'current' : 'waiting'}>
          <span className="auth-step-label">Step 2 · {complete ? 'Invitation accepted' : 'Accept the invitation'}</span>
          {!isAuthenticated && <span className="auth-meta">Available after you sign in.</span>}
        </li>
      </ol>}
      {canSubmit && <form onSubmit={submit} noValidate className="auth-form-fields" aria-busy={busy}>
        {['request', 'verify'].includes(mode) && <Field id="recovery-email" label="Account email address" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} hint="Use the address your institution approved." />}
        {mode === 'reset' && <>
          <Field id="new-password" label="New password" type="password" autoComplete="new-password" required minLength={12} value={password}
            onChange={(event) => setPassword(event.target.value)} onBlur={() => setTouched((value) => ({ ...value, password: true }))}
            hint="At least 12 characters. A short phrase is easier to remember." error={passwordError} />
          <Field id="confirm-password" label="Confirm new password" type="password" autoComplete="new-password" required minLength={12} value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)} onBlur={() => setTouched((value) => ({ ...value, confirmation: true }))} error={confirmationError} />
        </>}
        <Button type="submit" className="w-full" busy={busy}>{busy ? 'Please wait…' : mode === 'reset' ? 'Update password' : mode === 'invitation' ? 'Accept invitation' : mode === 'verify' ? 'Send verification email' : 'Send reset link'}</Button>
      </form>}
    </div>
    <footer className="auth-section auth-sheet-footer"><p className="auth-links"><Link to="/login" className="auth-link">Return to sign in</Link>{mode !== 'verify' && <Link to="/verify-email" className="auth-link">Verify email</Link>}</p></footer>
  </section></div>;
}
