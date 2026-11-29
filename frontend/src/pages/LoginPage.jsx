import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { authClient } from '../auth-client.js';
import StatusBanner from '../components/StatusBanner.jsx';
import { Button, Field } from '../components/ledger.jsx';
import { postLoginDestination } from '../lib/accountNavigation.js';

// A02: password sign-in is the primary path; institution SSO is a secondary
// path tied to the email entered above it, and says why it is unavailable.
function PasswordField({ value, onChange, onBlur, error }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="ledger-field">
      <label htmlFor="password">Password<span aria-hidden="true"> *</span></label>
      <div className="auth-password">
        <input id="password" type={visible ? 'text' : 'password'} autoComplete="current-password" value={value}
          onChange={onChange} onBlur={onBlur} required className="ledger-control"
          aria-invalid={error ? 'true' : undefined} aria-describedby={error ? 'password-error' : undefined} />
        <button type="button" className="ledger-icon-button" onClick={() => setVisible((shown) => !shown)}
          aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      {error && <span id="password-error" className="ledger-error">{error}</span>}
      {/* After the input so Tab goes email -> password -> sign in. */}
      <Link to="/forgot-password" className="auth-link auth-link--end">Forgot password?</Link>
    </div>
  );
}

function InstitutionSignIn({ email, emailValid }) {
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const [error, setError] = useState(() => new URLSearchParams(location.search).has('error')
    ? 'Institution sign-in did not complete. Use your approved account password or contact your administrator.' : null);
  const start = async () => {
    setBusy(true); setError(null);
    try {
      const result = await authClient.signIn.sso({ email: email.trim(), callbackURL: '/welcome', errorCallbackURL: '/login' });
      if (result.error) throw new Error('SSO unavailable');
    } catch { setError('Institution sign-in is unavailable for this address. Use your approved account password or contact your administrator.'); }
    finally { setBusy(false); }
  };
  return (
    <section className="auth-section" aria-labelledby="sso-heading">
      <h2 id="sso-heading" className="auth-section-title">Institution single sign-on</h2>
      <p id="sso-hint" className="auth-meta">
        {emailValid ? <>Continues as <span className="auth-mono">{email.trim()}</span> through your institution&rsquo;s identity provider.</>
          : 'Enter your institution email above to use single sign-on, if your institution has set it up.'}
      </p>
      {error && <StatusBanner type="error" message={error} />}
      <Button variant="secondary" className="w-full" busy={busy} disabled={!emailValid} aria-describedby="sso-hint" onClick={start}>
        {busy ? 'Connecting…' : 'Continue with institution sign-in'}
      </Button>
    </section>
  );
}

export default function LoginPage() {
  const { login, loginError, loggingIn, isAuthenticated, sessionExpired, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.signupEmail || '');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState({ email: false, password: false });
  const emailValid = /^\S+@\S+\.\S+$/.test(email);
  const emailError = touched.email && !emailValid ? 'Enter a valid email address, for example name@university.edu.pk.' : null;
  const passwordError = touched.password && !password ? 'Enter your password.' : null;
  const postLoginPath = postLoginDestination(location.state?.returnTo);
  useEffect(() => { if (isAuthenticated) navigate(postLoginPath, { replace: true }); }, [isAuthenticated, navigate, postLoginPath]);
  const handleSubmit = async (event) => {
    event.preventDefault(); setTouched({ email: true, password: true });
    if (!email.trim() || !password || !emailValid) return;
    if (await login(email.trim(), password)) navigate(postLoginPath, { replace: true });
  };
  return (
    <div className="auth-shell px-md py-xxl">
      <div className="auth-card auth-sheet mx-auto w-full max-w-lg">
        <header className="auth-sheet-header">
          <p className="auth-kicker">Operator sign-in</p>
          <h1>Sign in to irid.ai</h1>
          <p>Use the account your institution approved for you.</p>
        </header>
        <form onSubmit={handleSubmit} noValidate className="auth-form">
          {sessionExpired && <StatusBanner type="info" message="You were signed out after 15 minutes of inactivity. Sign in again to continue where you left off." onDismiss={clearSessionExpired} />}
          {location.state?.signupPending && <StatusBanner type="info" message="Request submitted. The platform owner must approve your account and activate its subscription before you can sign in." />}
          {loginError && <StatusBanner type="error" message={loginError} />}
          <Field id="email" label="Email address" type="email" autoComplete="username" inputMode="email" required
            value={email} onChange={(event) => setEmail(event.target.value)}
            onBlur={() => setTouched((value) => ({ ...value, email: true }))} error={emailError} />
          <PasswordField value={password} onChange={(event) => setPassword(event.target.value)}
            onBlur={() => setTouched((value) => ({ ...value, password: true }))} error={passwordError} />
          <Button type="submit" className="w-full" busy={loggingIn}>
            {!loggingIn && <LogIn aria-hidden="true" />}{loggingIn ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <InstitutionSignIn email={email} emailValid={emailValid} />
        <footer className="auth-section auth-sheet-footer">
          <p>No account yet? <Link to="/signup" className="auth-link">Request organization or timetable access</Link></p>
          <p className="ledger-annotation">Accounts that are pending approval or suspended cannot start a session.</p>
        </footer>
      </div>
    </div>
  );
}
