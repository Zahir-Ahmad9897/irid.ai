import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Fingerprint, Loader2, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';

export default function LoginPage() {
  const { login, loginError, loggingIn, isAuthenticated, sessionExpired, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.signupEmail || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const emailError = touched.email && !/^\S+@\S+\.\S+$/.test(email) ? 'Enter a valid email address.' : null;
  const passwordError = touched.password && !password ? 'Password is required.' : null;
  const redirectTo = location.state?.from || '/';

  useEffect(() => {
    if (isAuthenticated) navigate(redirectTo, { replace: true });
  }, [isAuthenticated, navigate, redirectTo]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setTouched({ email: true, password: true });
    if (!email.trim() || !password || emailError) return;
    if (await login(email.trim(), password)) navigate(redirectTo, { replace: true });
  };

  return (
    <div className="auth-shell min-h-screen flex items-center justify-center px-md">
      <div className="w-full max-w-sm animate-slide-up">
        <div className="flex flex-col items-center mb-lg">
          <div className="w-14 h-14 rounded-xl border-border-subtle flex items-center justify-center bg-surface-elevated mb-md">
            <Fingerprint className="w-7 h-7 text-primary" aria-hidden="true" />
          </div>
          <h1 className="text-headline-lg text-primary">irid.ai</h1>
          <p className="text-body-sm text-on-surface-muted mt-xs">Authorized administrators only</p>
        </div>

        <form onSubmit={handleSubmit} className="auth-card flat-card p-lg space-y-md">
          {sessionExpired && <StatusBanner type="info" message="You were signed out after 15 minutes of inactivity." onDismiss={clearSessionExpired} />}
          {location.state?.signupComplete && <StatusBanner type="success" message="Account created. Sign in to continue." />}
          {loginError && <StatusBanner type="error" message={loginError} />}
          <div className="space-y-xs">
            <label htmlFor="email" className="block text-label-md text-on-surface">Email address</label>
            <input id="email" type="email" inputMode="email" autoComplete="username" value={email}
              onChange={(event) => setEmail(event.target.value)} onBlur={() => setTouched((value) => ({ ...value, email: true }))}
              aria-invalid={emailError ? 'true' : undefined} aria-describedby={emailError ? 'email-error' : undefined}
              className={`w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md ${emailError ? 'border-status-error' : ''}`} required />
            {emailError && <p id="email-error" className="text-sm text-status-error">{emailError}</p>}
          </div>
          <div className="space-y-xs">
            <label htmlFor="password" className="block text-label-md text-on-surface">Password</label>
            <div className="relative">
              <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password}
                onChange={(event) => setPassword(event.target.value)} onBlur={() => setTouched((value) => ({ ...value, password: true }))}
                aria-invalid={passwordError ? 'true' : undefined} aria-describedby={passwordError ? 'password-error' : undefined}
                className={`w-full min-h-[44px] pl-md pr-12 py-sm rounded-md input-flat text-body-md ${passwordError ? 'border-status-error' : ''}`} required />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-on-surface-muted hover:text-secondary">
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
            {passwordError && <p id="password-error" className="text-sm text-status-error">{passwordError}</p>}
          </div>
          <button type="submit" disabled={loggingIn} className="w-full btn-primary py-sm px-6 rounded-lg flex items-center justify-center gap-sm text-body-md min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed">
            {loggingIn ? <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> : <LogIn className="w-5 h-5" aria-hidden="true" />}
            {loggingIn ? 'Signing in…' : 'Sign in'}
          </button>
          <p className="text-caption text-on-surface-muted text-center">Need an account? <Link to="/signup" className="text-primary underline">Sign up as an organization admin or timetable user</Link>.</p>
        </form>
      </div>
    </div>
  );
}
