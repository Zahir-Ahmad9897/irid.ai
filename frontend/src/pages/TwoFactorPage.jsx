import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { authClient } from '../auth-client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';

export default function TwoFactorPage({ setup = false }) {
  const { user } = useAuth();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [enrollment, setEnrollment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(false);
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (setup && !enrollment) {
        const result = await authClient.twoFactor.enable({ password });
        if (result.error) throw new Error('Enrollment failed');
        setEnrollment(result.data); setPassword('');
      } else {
        const result = backup && !setup ? await authClient.twoFactor.verifyBackupCode({ code, trustDevice: false })
          : await authClient.twoFactor.verifyTotp({ code, trustDevice: false });
        if (result.error) throw new Error('Verification failed');
        setCode('');
        if (setup) {
          const revoked = await authClient.revokeOtherSessions();
          if (revoked.error) throw new Error('Session revocation failed');
          setVerified(true);
        } else window.location.assign('/welcome');
      }
    } catch { setError('The security step could not be completed. Check your password or code and try again. If the challenge expired, sign in again.'); }
    finally { setBusy(false); }
  };
  const secret = enrollment?.totpURI ? new URL(enrollment.totpURI).searchParams.get('secret') : '';
  return <div className="auth-shell px-md py-xxl"><section className="auth-card mx-auto w-full max-w-lg rounded-2xl border border-border-subtle p-lg sm:p-xl" aria-labelledby="factor-title">
    <h1 id="factor-title" className="text-headline-lg">{setup ? 'Protect your account' : 'Verify your sign-in'}</h1>
    <p className="mt-sm text-body-sm text-on-surface-muted">{setup ? 'Use an authenticator app for password sign-in. Keep recovery codes in a private password manager.' : 'Enter your authenticator code or a saved recovery code.'}</p>
    {error && <div className="mt-md"><StatusBanner type="error" message={error} /></div>}
    {setup && !user && <p className="mt-md"><Link to="/login" className="text-primary underline">Sign in</Link> before setting up your authenticator.</p>}
    {setup && user?.twoFactorEnabled && !enrollment && <p role="status" className="mt-md">Two-factor authentication is already enabled.</p>}
    {enrollment && <div className="mt-md space-y-md">
      {!verified && <><label htmlFor="factor-secret" className="block text-label-md">Private setup key: add it to your authenticator</label><input id="factor-secret" value={secret} readOnly className="input-flat min-h-[44px] w-full px-sm font-mono" autoComplete="off" /></>}
      <p>Save these single-use recovery codes before leaving this page. They will not be stored in your browser.</p>
      <pre aria-label="Private recovery codes" className="overflow-x-auto rounded-lg border border-border-subtle p-md text-sm">{enrollment.backupCodes?.join('\n')}</pre>
    </div>}
    {verified ? <div className="mt-lg space-y-md"><p role="status">Authenticator confirmed and other sessions revoked. Save your recovery codes, then sign in again.</p><button type="button" className="btn-primary min-h-[44px] rounded-lg px-lg" onClick={async () => { const result = await authClient.signOut(); if (result.error) setError('Sign out failed. Please try again.'); else window.location.assign('/login'); }}>Finish and sign out</button></div>
      : (!setup || (user && (!user.twoFactorEnabled || enrollment))) && <form onSubmit={submit} className="mt-lg space-y-md" aria-busy={busy}>
        {setup && !enrollment ? <div><label htmlFor="factor-password" className="block text-label-md">Current password (empty for an SSO-only account)</label><input id="factor-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="input-flat mt-xs min-h-[44px] w-full px-md" /></div>
          : <div><label htmlFor="factor-code" className="block text-label-md">{backup ? 'Recovery code' : 'Authenticator code'}</label><input id="factor-code" autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'} required value={code} onChange={(event) => setCode(event.target.value)} className="input-flat mt-xs min-h-[44px] w-full px-md" /></div>}
        <button type="submit" disabled={busy} className="btn-primary min-h-[44px] w-full rounded-lg px-lg">{busy ? 'Please wait…' : setup && !enrollment ? 'Set up authenticator' : 'Verify code'}</button>
        {!setup && <button type="button" className="min-h-[44px] text-primary underline" onClick={() => { setBackup(!backup); setCode(''); }}>{backup ? 'Use authenticator instead' : 'Use a recovery code'}</button>}
      </form>}
    <Link to={setup ? '/welcome' : '/login'} className="mt-lg inline-block text-primary underline">{setup ? 'Return to workspace' : 'Start sign-in again'}</Link>
  </section></div>;
}
