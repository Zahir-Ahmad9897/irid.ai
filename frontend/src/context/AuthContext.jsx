import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authClient } from '../auth-client.js';
import { clearApiAccessToken } from '../auth-client.js';
import { managementApi } from '../management-api.js';
import { resolveEffectiveRole } from '../role-access-policy.js';

const AuthContext = createContext(null);
const INACTIVITY_LIMIT_MS = 15 * 60 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
export function AuthProvider({ children }) {
  const { data: session, isPending, refetch } = authClient.useSession();
  const [loginError, setLoginError] = useState(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessContext, setAccessContext] = useState(null);
  const [accessPending, setAccessPending] = useState(false);
  const timeoutRef = useRef(null);

  const logout = useCallback(async (expired = false) => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    clearApiAccessToken();
    await authClient.signOut();
    setSessionExpired(expired);
    await refetch();
  }, [refetch]);

  // Better Auth refetches the session when the tab regains focus and returns a
  // new object each time. Key access loading on the signed-in identity, not on
  // object identity, so switching tabs never remounts the open page.
  const sessionUserId = session?.user?.id || null;
  const sessionId = session?.session?.id || null;
  useEffect(() => {
    let active = true;
    if (!sessionUserId) { setAccessContext(null); return undefined; }
    setAccessPending(true);
    managementApi.context()
      .then((data) => { if (active) setAccessContext(data); })
      .catch(async () => { if (active) { setAccessContext(null); await logout(); } })
      .finally(() => { if (active) setAccessPending(false); });
    return () => { active = false; };
  }, [sessionUserId, sessionId, logout]);

  const login = useCallback(async (email, password) => {
    clearApiAccessToken();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const { data, error } = await authClient.signIn.email({ email, password });
      if (error) throw new Error(error.message || 'Invalid email or password.');
      if (data?.twoFactorRedirect) return false;
      setSessionExpired(false);
      await refetch();
      return true;
    } catch (error) {
      setLoginError(error.message || 'Sign in failed.');
      return false;
    } finally {
      setLoggingIn(false);
    }
  }, [refetch]);

  useEffect(() => {
    if (!session) return undefined;
    const resetTimer = () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => logout(true), INACTIVITY_LIMIT_MS);
    };
    resetTimer();
    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, resetTimer, { passive: true }));
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [session, logout]);

  const effectiveRole = resolveEffectiveRole(session, accessContext);
  const entitlements = useMemo(() => ({
    security: accessContext?.memberships?.some((membership) => membership.securityEnabled) || false,
    assessments: accessContext?.memberships?.some(m => m.assessmentsEnabled) || false,
    obe: accessContext?.memberships?.some(m => m.obeEnabled) || false,
    attendance_beta: accessContext?.memberships?.some((membership) => membership.attendanceEnabled) || false,
    timetable: accessContext?.externalTimetable?.enabled || accessContext?.memberships?.some((membership) => membership.timetableEnabled) || false,
  }), [accessContext]);

  const value = useMemo(() => ({
    isAuthenticated: !!session && !!effectiveRole,
    // Block the UI only for the first check; background refreshes keep the page mounted.
    isPending: (isPending && !session) || (!!session && accessPending && !accessContext),
    user: session?.user || null,
    role: effectiveRole,
    accessContext,
    entitlements,
    login,
    logout,
    loginError,
    loggingIn,
    sessionExpired,
    clearSessionExpired: () => setSessionExpired(false),
  }), [session, effectiveRole, accessContext, entitlements, isPending, accessPending, login, logout, loginError, loggingIn, sessionExpired]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
