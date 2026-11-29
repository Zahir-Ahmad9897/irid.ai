import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { authClient } from '../auth-client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { Button, Field } from '../components/ledger.jsx';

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
  const showForm = !verified && (!setup || (user && (!user.twoFactorEnabled || enrollment)));
  // A04: the code type in use is named in the kicker, label and hint; switching
  // to a recovery code lives in its own section, away from the primary action.
  const codeKind = backup ? 'Recovery code' : 'Authenticator code';
  return <div className="auth-shell px-md py-xxl"><section className="auth-card auth-sheet mx-auto w-full max-w-lg" aria-labelledby="factor-title">
    <header className="auth-sheet-header">
      <p className="auth-kicker">{setup ? (user?.twoFactorEnabled && !enrollment ? 'Account security · two-factor on' : 'Account security · step ' + (verified ? '3 of 3' : enrollment ? '2 of 3' : '1 of 3')) : 'Second step · ' + codeKind.toLowerCase()}</p>
      <h1 id="factor-title">{setup ? 'Protect your account' : 'Verify your sign-in'}</h1>
      <p>{setup ? 'Use an authenticator app for password sign-in. Keep recovery codes in a private password manager.' : backup ? 'Enter one of the single-use recovery codes you saved when you set up two-factor sign-in.' : 'Enter the 6-digit code shown in your authenticator app.'}</p>
    </header>
    <div className="auth-form">
      {error && <StatusBanner type="error" message={error} />}
      {setup && !user && <p><Link to="/login" className="auth-link">Sign in</Link> before setting up your authenticator.</p>}
      {setup && user?.twoFactorEnabled && !enrollment && <>
        <p role="status"><strong>Two-factor sign-in is on.</strong> Each password sign-in asks for a code from your authenticator app.</p>
        <ul className="auth-meta list-disc pl-lg">
          <li>Keep your recovery codes somewhere private; each works once if you lose your phone.</li>
          <li>If you lose both your phone and your codes, contact your institution administrator for help.</li>
        </ul>
        <Link to="/welcome" className="ledger-button ledger-button--primary">Return to workspace</Link>
      </>}
      {enrollment && <>
        {!verified && <Field id="factor-secret" label="Private setup key: add it to your authenticator" value={secret} readOnly autoComplete="off" className="auth-mono" />}
        <p>Save these single-use recovery codes before leaving this page. They will not be stored in your browser.</p>
        <pre aria-label="Private recovery codes" className="auth-codes">{enrollment.backupCodes?.join('\n')}</pre>
      </>}
      {verified && <>
        <p role="status">Authenticator confirmed and other sessions signed out. Save your recovery codes, then sign in again.</p>
        <Button className="w-full" onClick={async () => { const result = await authClient.signOut(); if (result.error) setError('Sign out failed. Please try again.'); else window.location.assign('/login'); }}>Finish and sign out</Button>
      </>}
      {showForm && <form onSubmit={submit} className="auth-form-fields" aria-busy={busy}>
        {setup && !enrollment
          ? <Field id="factor-password" type="password" autoComplete="current-password" label="Current password" hint="Leave empty if you only sign in through your institution." value={password} onChange={(event) => setPassword(event.target.value)} />
          : <Field id="factor-code" label={codeKind} required autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'}
              hint={backup ? 'Each recovery code works once.' : 'The code changes every 30 seconds.'} value={code} onChange={(event) => setCode(event.target.value)} />}
        <Button type="submit" className="w-full" busy={busy}>{busy ? 'Please wait…' : setup && !enrollment ? 'Set up authenticator' : 'Verify ' + codeKind.toLowerCase()}</Button>
      </form>}
    </div>
    {showForm && !setup && <section className="auth-section" aria-labelledby="factor-alt">
      <h2 id="factor-alt" className="auth-section-title">{backup ? 'Have your authenticator?' : 'No access to your authenticator?'}</h2>
      <Button variant="quiet" className="auth-start" onClick={() => { setBackup(!backup); setCode(''); }}>{backup ? 'Use authenticator code instead' : 'Use a recovery code instead'}</Button>
    </section>}
    {!(setup && user?.twoFactorEnabled && !enrollment) && <footer className="auth-section auth-sheet-footer"><Link to={setup ? '/welcome' : '/login'} className="auth-link">{setup ? 'Return to workspace' : 'Start sign-in again'}</Link></footer>}
  </section></div>;
}
