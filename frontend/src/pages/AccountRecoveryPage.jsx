import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { authClient } from '../auth-client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';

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
  const title = { request: 'Recover your account', reset: 'Choose a new password', verify: 'Verify your email', invitation: 'Institution invitation' }[mode];
  const invalidReset = mode === 'reset' && (!token || new URLSearchParams(location.search).has('error'));
  const submit = async (event) => {
    event.preventDefault(); setFeedback(null);
    if (mode === 'reset' && (password.length < 12 || password !== confirmation)) {
      setFeedback({ type: 'error', message: 'Use at least 12 characters and enter the same password twice.' }); return;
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
  return <div className="auth-shell px-md py-xxl"><section className="auth-card mx-auto w-full max-w-lg rounded-2xl border border-border-subtle p-lg sm:p-xl" aria-labelledby="account-action-title">
    <h1 id="account-action-title" className="text-headline-lg">{title}</h1>
    <p className="mt-sm text-body-sm text-on-surface-muted">Account recovery does not change your institution approval or role.</p>
    {feedback && <div className="mt-md"><StatusBanner {...feedback} /></div>}
    {invalidReset && !complete && <p role="alert" className="mt-md">This recovery link is missing or invalid. <Link className="text-primary underline" to="/forgot-password">Request a new link</Link>.</p>}
    {mode === 'invitation' && !isAuthenticated && <p className="mt-md"><Link to="/login" state={{ returnTo: `/accept-invitation?id=${encodeURIComponent(invitationId)}` }} className="text-primary underline">Sign in with the invited account</Link> to continue.</p>}
    {mode === 'invitation' && !invitationId && <p role="alert" className="mt-md">This invitation link is incomplete. Ask your institution administrator for a new invitation.</p>}
    {!complete && !invalidReset && (mode !== 'invitation' || (isAuthenticated && invitationId)) && <form onSubmit={submit} className="mt-lg space-y-md" aria-busy={busy}>
      {['request', 'verify'].includes(mode) && <div><label htmlFor="recovery-email" className="block text-label-md">Account email address</label><input id="recovery-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required className="input-flat mt-xs min-h-[44px] w-full px-md" /></div>}
      {mode === 'reset' && <><div><label htmlFor="new-password" className="block text-label-md">New password (at least 12 characters)</label><input id="new-password" type="password" autoComplete="new-password" minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} required className="input-flat mt-xs min-h-[44px] w-full px-md" /></div><div><label htmlFor="confirm-password" className="block text-label-md">Confirm new password</label><input id="confirm-password" type="password" autoComplete="new-password" minLength={12} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required className="input-flat mt-xs min-h-[44px] w-full px-md" /></div></>}
      <button disabled={busy} className="btn-primary min-h-[44px] w-full rounded-lg px-lg" type="submit">{busy ? 'Please wait…' : mode === 'reset' ? 'Update password' : mode === 'invitation' ? 'Accept invitation' : 'Send email'}</button>
    </form>}
    <div className="mt-lg flex flex-wrap gap-md text-body-sm"><Link to="/login" className="text-primary underline">Return to sign in</Link>{mode !== 'verify' && <Link to="/verify-email" className="text-primary underline">Verify email</Link>}</div>
  </section></div>;
}
