import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Fingerprint, Loader2, LockKeyhole, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { postLoginDestination } from '../lib/accountNavigation.js';

export default function LoginPage() {
  const { login, loginError, loggingIn, isAuthenticated, sessionExpired, clearSessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.signupEmail || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [ssoError, setSsoError] = useState(() => new URLSearchParams(location.search).has('error')
    ? 'Institution sign-in did not complete. Use your approved account password or contact your administrator.' : null);
  const [touched, setTouched] = useState({ email: false, password: false });
  const emailError = touched.email && !/^\S+@\S+\.\S+$/.test(email) ? 'Enter a valid email address.' : null;
  const passwordError = touched.password && !password ? 'Password is required.' : null;
  const postLoginPath = postLoginDestination(location.state?.returnTo);
  useEffect(() => { if (isAuthenticated) navigate(postLoginPath, { replace: true }); }, [isAuthenticated, navigate, postLoginPath]);
  const handleSubmit = async (event) => {
    event.preventDefault(); setTouched({ email: true, password: true });
    if (!email.trim() || !password || emailError) return;
    if (await login(email.trim(), password)) navigate(postLoginPath, { replace: true });
  };
  return <div className="auth-shell px-md py-xxl"><div className="auth-card mx-auto w-full max-w-lg rounded-2xl border border-border-subtle p-lg shadow-level-3 sm:p-xl animate-slide-up">
    <div className="mb-lg flex flex-col items-center text-center"><div className="mb-md flex h-14 w-14 items-center justify-center rounded-xl bg-primary-soft"><Fingerprint className="h-7 w-7 text-primary" /></div><h1 className="text-headline-lg">Sign in to irid.ai</h1><p className="mt-xs text-body-sm text-on-surface-muted">Use your approved institution account to continue.</p></div>
      <form onSubmit={handleSubmit} className="space-y-md">
        {sessionExpired && <StatusBanner type="info" message="You were signed out after 15 minutes of inactivity." onDismiss={clearSessionExpired} />}
        {location.state?.signupPending && <StatusBanner type="info" message="Request submitted. The platform owner must approve your account and activate its subscription before you can sign in." />}
        {loginError && <StatusBanner type="error" message={loginError} />}
        <div className="space-y-xs"><label htmlFor="email" className="block text-label-md">Email address</label><input id="email" type="email" autoComplete="username" value={email} onChange={(event)=>setEmail(event.target.value)} onBlur={()=>setTouched((value)=>({...value,email:true}))} aria-invalid={emailError?'true':undefined} aria-describedby={emailError?'email-error':undefined} className={`input-flat min-h-[44px] w-full px-md ${emailError?'border-status-error':''}`} required/>{emailError&&<p id="email-error" className="text-sm text-status-error">{emailError}</p>}</div>
        <div className="space-y-xs"><label htmlFor="password" className="block text-label-md">Password</label><div className="relative"><input id="password" type={showPassword?'text':'password'} autoComplete="current-password" value={password} onChange={(event)=>setPassword(event.target.value)} onBlur={()=>setTouched((value)=>({...value,password:true}))} aria-invalid={passwordError?'true':undefined} aria-describedby={passwordError?'password-error':undefined} className={`input-flat min-h-[44px] w-full pl-md pr-12 ${passwordError?'border-status-error':''}`} required/><button type="button" onClick={()=>setShowPassword((value)=>!value)} aria-label={showPassword?'Hide password':'Show password'} aria-pressed={showPassword} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-on-surface-muted">{showPassword?<EyeOff className="h-4 w-4"/>:<Eye className="h-4 w-4"/>}</button></div>{passwordError&&<p id="password-error" className="text-sm text-status-error">{passwordError}</p>}</div>
        <button type="submit" disabled={loggingIn} className="btn-primary flex min-h-[44px] w-full items-center justify-center gap-sm rounded-lg px-lg">{loggingIn?<Loader2 className="h-5 w-5 animate-spin"/>:<LogIn className="h-5 w-5"/>}{loggingIn?'Signing in…':'Sign in'}</button>
        <div className="flex items-start gap-sm rounded-md bg-surface-base p-sm text-caption text-on-surface-muted"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0"/><span>Pending or suspended accounts cannot start a protected session.</span></div><p className="text-center text-caption text-on-surface-muted">Need an account? <Link to="/signup" className="text-primary underline">Request organization or timetable access</Link>.</p>
        <Link to="/forgot-password" className="block text-center text-body-sm text-primary underline">Forgot your password?</Link>
        {ssoError && <StatusBanner type="error" message={ssoError} />}
        <button type="button" disabled={ssoBusy || !email.trim()} className="btn-secondary min-h-[44px] w-full rounded-lg px-lg" onClick={async () => {
          setSsoBusy(true); setSsoError(null);
          try {
            const result = await authClient.signIn.sso({ email: email.trim(), callbackURL: '/welcome', errorCallbackURL: '/login' });
            if (result.error) throw new Error('SSO unavailable');
          } catch { setSsoError('Institution sign-in is unavailable for this address. Use your approved account password or contact your administrator.'); }
          finally { setSsoBusy(false); }
        }}>{ssoBusy ? 'Connecting…' : 'Continue with institution sign-in'}</button>
      </form>
  </div></div>;
}
