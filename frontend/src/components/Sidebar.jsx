import { academicApi } from '../academic-api.js';
import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, ScanFace, UserPlus, ScrollText, Users, Layers,
  Video, LogOut, Menu, X, ShieldCheck, CalendarDays, BookOpenCheck,
  Megaphone,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

const NAV_ITEMS = [
  { to: '/obe', label: 'Outcome based education', Icon: BookOpenCheck, roles: ['org_admin','department_admin','teacher'], module: 'obe' },
  { to: '/attendance-reports', label: 'Attendance reports', Icon: CalendarDays, roles: ['org_admin','department_admin','teacher'], module: 'attendance_beta' },
  { to: '/dashboard', label: 'Overview', Icon: LayoutDashboard, roles: ['org_admin', 'department_admin'], anyModule: true },
  { to: '/live', label: 'Camera check-in', Icon: Video, roles: ['org_admin', 'department_admin'], module: 'security' },
  { to: '/recognize', label: 'Image verification', Icon: ScanFace, roles: ['org_admin', 'department_admin'], module: 'security' },
  { to: '/enroll', label: 'Face enrollment', Icon: UserPlus, roles: ['org_admin', 'department_admin'], anyModule: true },
  { to: '/bulk-enroll', label: 'Bulk enrollment', Icon: Layers, roles: ['org_admin', 'department_admin'], anyModule: true },
  { to: '/logs', label: 'Entry logs', Icon: ScrollText, roles: ['org_admin', 'department_admin', 'log_viewer'], module: 'security' },
  { to: '/reports', label: 'Reports', Icon: BookOpenCheck, roles: ['org_admin', 'department_admin', 'log_viewer'], module: 'security' },
  { to: '/attendance', label: 'Attendance', Icon: CalendarDays, roles: ['org_admin', 'department_admin'], module: 'attendance_beta' },
  { to: '/entities', label: 'Students & faculty', Icon: Users, roles: ['org_admin', 'department_admin'], anyModule: true },
  { to: '/announcements', label: 'Announcements', Icon: Megaphone, roles: ['org_admin', 'department_admin', 'teacher'] },
  { to: '/administration', label: 'Administration', roleLabels: { department_admin: 'Academic setup' }, Icon: ShieldCheck, roles: ['super_admin', 'org_admin', 'department_admin'] },
  { to: '/teaching', label: 'My teaching schedule', Icon: CalendarDays, roles: ['teacher'], module: 'attendance_beta' },
  { to: '/gradebook', label: 'Assessments', roleLabels: { department_admin: 'Department results', org_admin: 'Organization results' }, Icon: BookOpenCheck, roles: ['teacher', 'department_admin', 'org_admin'], module: 'assessments' },
];

function Navigation({ onNavigate }) {
  const { user, role, entitlements, accessContext, logout } = useAuth();
  const [switchError, setSwitchError] = useState('');
  const location = useLocation();
  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(role)
    && (!item.module || entitlements?.[item.module])
    && (!item.anyModule || entitlements?.security || entitlements?.attendance_beta));
  return (
    <div className="flex h-full flex-col bg-surface-base">
      <div className="p-lg flex items-center gap-md border-b border-border-subtle">
        <img src="/irid.ai-logo.png" alt="" className="w-10 h-10 object-contain" />
        <div><p className="text-[17px] leading-tight font-bold text-primary">irid.ai</p><p className="text-caption text-on-surface-muted">Institution operations</p></div>
      </div>
      {(accessContext?.allMemberships?.length||0)>1 && <div className="p-md"><label className="block text-body-sm">Institution<select className="input-flat min-h-[44px] w-full" value={accessContext.activeOrganizationId||''} onChange={async e=>{setSwitchError('');try{await academicApi.switchOrganization(e.target.value);window.location.assign('/');}catch(error){setSwitchError(error.message);}}}>{accessContext.allMemberships.map(m=><option key={m.organizationId} value={m.organizationId}>{m.organizationName}</option>)}</select></label>{switchError&&<p role="alert" className="mt-xs text-caption text-status-error">{switchError}</p>}</div>}
      <ul className="flex flex-col gap-xs flex-grow overflow-y-auto px-sm py-md">
        {visibleItems.map(({ to, label, roleLabels, Icon }) => {
          const active = location.pathname === to || location.pathname.startsWith(`${to}/`);
          const resolvedLabel = roleLabels?.[role] || label;
          return <li key={to}><NavLink to={to} onClick={onNavigate} aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-md px-md py-sm rounded-lg text-body-sm font-medium min-h-[44px] transition-colors ${active ? 'bg-sidebar-active text-primary border-l-2 border-sidebar-active-border' : 'text-on-surface-variant hover:bg-surface-hover hover:text-on-surface'}`}>
            <Icon aria-hidden="true" className="w-5 h-5 shrink-0" strokeWidth={1.75} />{resolvedLabel}
          </NavLink></li>;
        })}
      </ul>
      <div className="p-md border-t border-border-subtle">
        <div className="flex items-center justify-between gap-sm mb-sm">
          <div className="min-w-0"><p className="text-body-sm text-on-surface truncate">{user?.name || user?.email}</p><p className="text-caption text-on-surface-muted capitalize">{role}</p></div>
          <button type="button" onClick={() => logout()} className="shrink-0 p-2 min-w-[44px] min-h-[44px] rounded-lg text-on-surface-variant hover:text-status-error hover:bg-status-error-bg" aria-label="Sign out"><LogOut aria-hidden="true" className="w-4 h-4 mx-auto" /></button>
        </div>
        <p className="text-caption text-on-surface-muted">Privacy-first · images are transient</p>
      </div>
    </div>
  );
}

export default function Sidebar() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const drawerRef = useRef(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const main = document.getElementById('main-content');
    const close = (event) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.body.style.overflow = 'hidden';
    main?.setAttribute('inert', '');
    drawerRef.current?.querySelector('a')?.focus();
    window.addEventListener('keydown', close);
    return () => { document.body.style.overflow = ''; main?.removeAttribute('inert'); window.removeEventListener('keydown', close); };
  }, [open]);
  return <>
    <aside className="hidden lg:block h-screen w-64 fixed left-0 top-0 border-r border-border-subtle z-50 flat-sidebar" aria-label="Primary"><Navigation /></aside>
    <header className="lg:hidden fixed inset-x-0 top-0 h-16 z-50 bg-surface-base border-b border-border-subtle flex items-center justify-between px-md">
      <div className="flex items-center gap-sm"><img src="/irid.ai-logo.png" alt="" className="w-8 h-8" /><span className="font-bold text-primary">irid.ai</span></div>
      <button ref={buttonRef} type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls="mobile-navigation" aria-label={open ? 'Close menu' : 'Open menu'} className="min-w-[44px] min-h-[44px] grid place-items-center rounded-lg hover:bg-surface-hover">{open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</button>
    </header>
    {open && <div className="lg:hidden fixed inset-0 z-40 bg-black/70" onClick={() => setOpen(false)} aria-hidden="true" />}
    {open && <aside ref={drawerRef} id="mobile-navigation" className="lg:hidden fixed top-16 bottom-0 left-0 z-50 w-[min(19rem,88vw)] border-r border-border-subtle" aria-label="Primary"><Navigation onNavigate={() => { setOpen(false); buttonRef.current?.focus(); }} /></aside>}
  </>;
}
