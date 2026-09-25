import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Building2, ChevronRight, ShieldCheck, Moon, Sun } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';

const TITLES = {
  '/dashboard': 'Overview',
  '/tasks': 'My tasks',
  '/live': 'Camera check-in',
  '/recognize': 'Image verification',
  '/enroll': 'Face enrollment',
  '/bulk-enroll': 'Bulk enrollment',
  '/logs': 'Activity log',
  '/incidents': 'Security incidents',
  '/entities': 'Identity directory',
  '/administration': 'Administration',
  '/semester-scheduling': 'Semester scheduling',
  '/teaching': 'My teaching schedule',
  '/gradebook': 'Assessments',
  '/obe': 'Outcome based education',
  '/attendance-reports': 'Attendance reports',
  '/announcements': 'Announcements',
  '/attendance': 'Attendance',
  '/reports': 'Recognition report',
};

const AREAS = {
  '/dashboard': 'Home',
  '/tasks': 'Home',
  '/announcements': 'Home',
  '/live': 'Security operations',
  '/recognize': 'Security operations',
  '/logs': 'Security operations',
  '/incidents': 'Security operations',
  '/enroll': 'Identity',
  '/bulk-enroll': 'Identity',
  '/entities': 'Identity',
  '/teaching': 'Academics and quality',
  '/gradebook': 'Academics and quality',
  '/obe': 'Academics and quality',
  '/attendance-reports': 'Academics and quality',
  '/administration': 'Administration',
};

function resolveInstitution(accessContext) {
  return accessContext?.allMemberships?.find(
    (membership) => membership.organizationId === accessContext.activeOrganizationId,
  ) || accessContext?.memberships?.[0] || null;
}

export default function AppHeader() {
  const { pathname } = useLocation();
  const { user, role, accessContext } = useAuth();
  const title = TITLES[pathname] || 'Institution operations';
  const area = AREAS[pathname] || 'Operations';
  const identity = user?.name || user?.email || 'Signed-in user';
  const [notifications, setNotifications] = useState([]);
  const [open, setOpen] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('irid-theme') === 'dark');
  const institution = resolveInstitution(accessContext);
  const contextLabel = useMemo(() => {
    if (role === 'super_admin') return 'Platform administration';
    const activeMemberships = (accessContext?.memberships || []).filter(
      (membership) => !accessContext?.activeOrganizationId
        || membership.organizationId === accessContext.activeOrganizationId,
    );
    const departments = [...new Set(activeMemberships.map(
      (membership) => membership.departmentName || membership.department?.name,
    ).filter(Boolean))];
    return [institution?.organizationName || 'Institution unavailable', departments.length === 1 ? departments[0] : null]
      .filter(Boolean)
      .join(' · ');
  }, [accessContext, institution, role]);

  useEffect(() => {
    let mounted = true;
    const fetchNotifications = () => {
      managementApi.notifications()
        .then((data) => {
          if (!mounted) return;
          setNotifications(data.notifications || []);
          setNotificationError('');
        })
        .catch(() => {
          if (mounted) setNotificationError('Notifications could not be refreshed.');
        });
    };
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 30000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  const unreadCount = notifications.filter((item) => !item.readAt).length;
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('irid-theme', dark ? 'dark' : 'light'); }, [dark]);

  return (
    <header className="fixed inset-x-0 top-0 z-40 hidden h-16 items-center justify-between border-b border-border-subtle bg-surface-elevated px-xl lg:left-64 lg:flex">
      <div className="min-w-0">
        <div className="flex items-center gap-xs text-label-sm uppercase tracking-wider text-secondary" aria-label={`Current area: ${area}`}>
          <span>{area}</span>
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="text-on-surface-muted">{title}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-xs text-body-sm text-on-surface" title={contextLabel}>
          <Building2 aria-hidden="true" className="h-4 w-4 shrink-0 text-on-surface-muted" />
          <span className="max-w-[34rem] truncate font-semibold">{contextLabel}</span>
        </div>
      </div>

      <div className="flex items-center gap-md">
        <button type="button" onClick={() => setDark((value) => !value)} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>{dark ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}</button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-label={`${unreadCount} unread notifications`}
            className="relative grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover"
          >
            <Bell className="h-5 w-5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-status-error px-1 text-center text-[10px] font-bold leading-[18px] text-white" aria-hidden="true">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
          {open && (
            <div className="absolute right-0 top-12 w-80 rounded-lg border border-border-subtle bg-surface-elevated p-sm shadow-level-2" role="dialog" aria-label="Notifications">
              <div className="flex items-center justify-between px-sm py-xs">
                <p className="text-label-md">Notifications</p>
                <span className="text-caption text-on-surface-muted">{unreadCount} unread</span>
              </div>
              {notificationError && <p role="status" className="mx-sm mb-sm rounded-md bg-status-warning-bg p-sm text-caption text-on-surface">{notificationError}</p>}
              {notifications.length ? notifications.slice(0, 5).map((item) => (
                <div key={item.id} className="border-t border-border-subtle px-sm py-sm text-body-sm">
                  <p className={item.readAt ? 'text-on-surface-variant' : 'font-semibold text-on-surface'}>{item.message}</p>
                  <p className="mt-xs text-caption text-on-surface-muted">{new Date(item.createdAt).toLocaleString()}</p>
                </div>
              )) : (
                <p className="px-sm py-md text-body-sm text-on-surface-muted">No notifications.</p>
              )}
              <Link to="/announcements" onClick={() => setOpen(false)} className="mt-xs block min-h-[40px] rounded-md px-sm py-sm text-center text-body-sm font-semibold text-primary hover:bg-surface-hover">
                View announcements
              </Link>
            </div>
          )}
        </div>

        <div className="flex items-center gap-xs rounded-md bg-secondary-soft px-sm py-xs text-caption font-semibold text-secondary">
          <ShieldCheck aria-hidden="true" className="h-4 w-4" />
          Protected session
        </div>
        <div className="border-l border-border-subtle pl-md text-right">
          <p className="max-w-52 truncate text-body-sm font-medium text-on-surface">{identity}</p>
          <p className="text-caption capitalize text-on-surface-muted">{role?.replaceAll('_', ' ')}</p>
        </div>
      </div>
    </header>
  );
}
