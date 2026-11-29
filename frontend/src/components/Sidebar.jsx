import { academicApi } from '../academic-api.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, ScanFace, UserPlus, ScrollText, Users, Layers,
  Video, LogOut, Menu, X, ShieldCheck, CalendarDays, BookOpenCheck,
  Megaphone, Building2, ClipboardCheck, ShieldAlert, CalendarRange, ArrowLeft, Cpu,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useLocale } from '../context/LocaleContext.jsx';
import { BrandLockup, BrandMark } from './BrandMark';

export const NAV_GROUPS = [
  {
    label: 'Home',
    items: [
      { to: '/account-security', label: 'Account security', Icon: ShieldCheck, roles: ['super_admin', 'org_admin', 'department_admin', 'teacher', 'student', 'log_viewer', 'external_user'] },
      { to: '/timetable', label: 'Auto-generate timetable', Icon: CalendarRange, roles: ['external_user'], module: 'timetable' },
      { to: '/tasks', label: 'My tasks', Icon: ClipboardCheck, roles: ['org_admin', 'department_admin', 'teacher', 'log_viewer'] },
      { to: '/dashboard', label: 'Overview', Icon: LayoutDashboard, roles: ['org_admin', 'department_admin'], anyModule: true },
      { to: '/teaching', label: 'My teaching schedule', Icon: CalendarDays, roles: ['teacher'], module: 'attendance_beta' },
      { to: '/announcements', label: 'Announcements', Icon: Megaphone, roles: ['org_admin', 'department_admin', 'teacher', 'student'] },
    ],
  },
  {
    label: 'Security operations',
    items: [
      { to: '/live', label: 'Live recognition', Icon: Video, roles: ['org_admin', 'department_admin'], module: 'security' },
      { to: '/edge', label: 'Edge cameras', Icon: Cpu, roles: ['org_admin', 'department_admin'], module: 'security' },
      { to: '/recognize', label: 'Image verification', Icon: ScanFace, roles: ['org_admin', 'department_admin'], module: 'security' },
      { to: '/incidents', label: 'Security incidents', Icon: ShieldAlert, roles: ['org_admin', 'department_admin', 'log_viewer'], module: 'security' },
      { to: '/logs', label: 'Activity log', Icon: ScrollText, roles: ['org_admin', 'department_admin', 'log_viewer'], module: 'security' },
      { to: '/reports', label: 'Reports', Icon: BookOpenCheck, roles: ['org_admin', 'department_admin', 'log_viewer'], module: 'security' },
    ],
  },
  {
    label: 'Identity',
    items: [
      { to: '/entities', label: 'Identity directory', Icon: Users, roles: ['org_admin', 'department_admin'], anyModule: true },
      { to: '/enroll', label: 'Enroll identity', Icon: UserPlus, roles: ['org_admin', 'department_admin'], anyModule: true },
      { to: '/bulk-enroll', label: 'Bulk enrollment', Icon: Layers, roles: ['org_admin', 'department_admin'], anyModule: true },
    ],
  },
  {
    label: 'Academics and quality',
    items: [
      { to: '/attendance', label: 'Attendance cameras', Icon: CalendarDays, roles: ['org_admin', 'department_admin'], module: 'attendance_beta' },
      { to: '/attendance-reports', label: 'Attendance reports', Icon: CalendarDays, roles: ['org_admin', 'department_admin', 'teacher'], module: 'attendance_beta' },
      { to: '/gradebook', label: 'Assessments', roleLabels: { department_admin: 'Department results', org_admin: 'Organization results' }, Icon: BookOpenCheck, roles: ['teacher', 'department_admin', 'org_admin'], module: 'assessments' },
      { to: '/obe', label: 'Outcome based education', Icon: BookOpenCheck, roles: ['org_admin', 'department_admin', 'teacher'], module: 'obe' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/semester-scheduling', label: 'Semester scheduling', Icon: CalendarRange, roles: ['org_admin'], module: 'attendance_beta' },
      { to: '/timetable', label: 'Auto-generate timetable', Icon: CalendarRange, roles: ['org_admin', 'department_admin'], module: 'timetable' },
      { to: '/administration', label: 'Administration', roleLabels: { department_admin: 'Academic setup' }, Icon: ShieldCheck, roles: ['super_admin', 'org_admin', 'department_admin'] },
    ],
  },
];

function activeOrganization(accessContext) {
  return accessContext?.allMemberships?.find(
    (membership) => membership.organizationId === accessContext.activeOrganizationId,
  ) || accessContext?.memberships?.[0] || null;
}

function Navigation({ onNavigate, showMenus = true, controlIdPrefix = 'desktop' }) {
  const { user, role, entitlements, accessContext, logout } = useAuth();
  const { locale, setLocale, t } = useLocale();
  const [switchError, setSwitchError] = useState('');
  const [switching, setSwitching] = useState(false);
  const location = useLocation();
  const organization = activeOrganization(accessContext);
  const userName = user?.name || user?.email || 'User';
  const userInitials = userName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const groups = useMemo(() => NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(role)
      && (!item.module || entitlements?.[item.module])
      && (!item.anyModule || Object.values(entitlements || {}).some(Boolean))),
  })).filter((group) => group.items.length), [role, entitlements]);

  const switchOrganization = async (organizationId) => {
    if (!organizationId || organizationId === accessContext?.activeOrganizationId) return;
    setSwitchError('');
    setSwitching(true);
    try {
      await academicApi.switchOrganization(organizationId);
      window.location.assign('/');
    } catch (error) {
      setSwitchError(error.message);
      setSwitching(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-surface-base">
      <NavLink to="/welcome" onClick={onNavigate} aria-label="SSMS welcome" className="flex h-16 shrink-0 items-center border-b border-border-subtle px-md">
        <BrandLockup markClassName="h-9 w-9" nameClassName="text-[18px]" subtitleClassName="block text-[11px] font-medium leading-tight text-on-surface-muted" />
      </NavLink>

      {showMenus && !['super_admin', 'external_user'].includes(role) && (
        <div className="border-b border-border-subtle p-md">
          <div className="mb-xs flex items-center gap-xs text-caption font-semibold uppercase tracking-wide text-on-surface-muted">
            <Building2 aria-hidden="true" className="h-3.5 w-3.5" />
            Active institution
          </div>
          {(accessContext?.allMemberships?.length || 0) > 1 ? (
            <label htmlFor={`${controlIdPrefix}-active-organization`} className="block">
              <span className="sr-only">Active institution</span>
              <select
                id={`${controlIdPrefix}-active-organization`}
                name="activeOrganization"
                className="input-flat min-h-[44px] w-full px-sm"
                value={accessContext?.activeOrganizationId || ''}
                disabled={switching}
                onChange={(event) => switchOrganization(event.target.value)}
              >
                {accessContext.allMemberships.map((membership) => (
                  <option key={membership.organizationId} value={membership.organizationId}>
                    {membership.organizationName}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="truncate text-body-sm font-semibold text-on-surface">
              {organization?.organizationName || 'Institution unavailable'}
            </p>
          )}
          {switching && <p role="status" className="mt-xs text-caption text-on-surface-muted">Switching institution…</p>}
          {switchError && <p role="alert" className="mt-xs text-caption text-status-error">{switchError}</p>}
        </div>
      )}

      {showMenus ? <nav aria-label="Primary" className="flex-grow overflow-y-auto px-sm py-md">
        {groups.map((group) => (
          <section key={group.label} aria-labelledby={`${controlIdPrefix}-nav-${group.label.replace(/\s+/g, '-').toLowerCase()}`} className="mb-md">
            <h2 id={`${controlIdPrefix}-nav-${group.label.replace(/\s+/g, '-').toLowerCase()}`} className="px-md pb-xs text-caption font-semibold uppercase tracking-wider text-on-surface-muted">
              {t(group.label)}
            </h2>
            <ul className="flex flex-col gap-xs">
              {group.items.map(({ to, label, roleLabels, Icon }) => {
                const active = location.pathname === to || location.pathname.startsWith(`${to}/`);
                const resolvedLabel = roleLabels?.[role] || label;
                return (
                  <li key={to}>
                    <NavLink
                      to={to}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-[44px] items-center gap-md rounded-lg px-md py-sm text-body-sm font-medium transition-colors ${active ? 'border-l-2 border-sidebar-active-border bg-sidebar-active text-primary' : 'text-on-surface-variant hover:bg-surface-hover hover:text-on-surface'}`}
                    >
                      <Icon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                      {t(resolvedLabel)}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav> : <div className="flex-grow" aria-hidden="true" />}

      <div className="border-t border-border-subtle p-md">
        <div className="mb-sm flex items-center justify-between gap-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-soft text-label-md font-bold text-primary" aria-hidden="true">{userInitials}</span>
            <div className="min-w-0">
              <p className="truncate text-body-sm font-semibold text-on-surface">{userName}</p>
            </div>
          </div>
          <button type="button" onClick={() => logout()} className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg p-2 text-on-surface-variant hover:bg-status-error-bg hover:text-status-error" aria-label="Sign out">
            <LogOut aria-hidden="true" className="mx-auto h-4 w-4" />
          </button>
        </div>
        <label htmlFor={`${controlIdPrefix}-interface-language`} className="block text-caption text-on-surface-muted">
          <span className="sr-only">Interface language</span>
          <select id={`${controlIdPrefix}-interface-language`} name="interfaceLanguage" value={locale} onChange={(event) => setLocale(event.target.value)} className="input-flat min-h-[40px] w-full px-sm" aria-label="Interface language">
            <option value="en">English</option>
            <option value="ur">اردو</option>
          </select>
        </label>
      </div>
    </div>
  );
}

export default function Sidebar() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const drawerRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { accessContext, role } = useAuth();
  const currentGroup = NAV_GROUPS.find(group => group.items.some(item => item.to === location.pathname && item.roles.includes(role)));
  const currentItem = currentGroup?.items.find(item => item.to === location.pathname && item.roles.includes(role));
  const organization = activeOrganization(accessContext);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const main = document.getElementById('main-content');
    const close = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    main?.setAttribute('inert', '');
    drawerRef.current?.querySelector('a, select, button')?.focus();
    window.addEventListener('keydown', close);
    return () => {
      desktop.removeEventListener('change', closeOnDesktop);
      document.body.style.overflow = previousOverflow;
      main?.removeAttribute('inert');
      window.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <>
      <aside className="fixed left-0 top-0 z-50 hidden h-screen w-52 border-r border-border-subtle lg:block flat-sidebar" aria-label="Account sidebar">
        <Navigation />
      </aside>
      <header className="fixed inset-x-0 top-0 z-50 flex h-16 items-center justify-between border-b border-border-subtle bg-background px-md lg:hidden">
        <div className="flex min-w-0 items-center gap-sm">
          <button type="button" onClick={() => navigate(-1)} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg hover:bg-surface-hover" aria-label="Go back to the previous page" title="Back"><ArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
          <BrandMark className="h-8 w-8 shrink-0" />
          <div className="min-w-0">
            <span className="brand-wordmark block font-bold tracking-[.06em] text-on-surface">SSMS</span>
            <span className="block truncate text-caption text-on-surface-muted">{currentItem ? <span aria-current="page">{currentGroup.label} / {currentItem.roleLabels?.[role] || currentItem.label}</span> : organization?.organizationName || 'Institution operations'}</span>
          </div>
        </div>
        <button ref={buttonRef} type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="mobile-navigation" aria-label={open ? 'Close menu' : 'Open menu'} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg hover:bg-surface-hover">
          {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
      </header>
      {open && <div className="fixed inset-0 z-40 bg-black/70 lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" />}
      {open && (
        <aside ref={drawerRef} id="mobile-navigation" className="fixed bottom-0 left-0 top-16 z-50 w-[min(19rem,88vw)] border-r border-border-subtle lg:hidden" aria-label="Application navigation">
          <Navigation controlIdPrefix="mobile" onNavigate={() => { setOpen(false); buttonRef.current?.focus(); }} />
        </aside>
      )}
    </>
  );
}
