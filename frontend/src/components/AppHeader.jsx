import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, ChevronDown, Home, Moon, ShieldCheck, Sun } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';
import { NAV_GROUPS } from './Sidebar.jsx';

const ALL_ROLES = ['super_admin', 'org_admin', 'department_admin', 'teacher', 'student', 'log_viewer', 'external_user'];

// Notifications that open the page they are about (FR-TIMETABLE-NOTIFY-001).
const NOTIFICATION_LINKS = { TIMETABLE_UPDATED: '/teaching' };

function allowedItems(group, role, entitlements) {
  return group.items.filter((item) => item.roles.includes(role)
    && (!item.module || entitlements?.[item.module])
    && (!item.anyModule || Object.values(entitlements || {}).some(Boolean)));
}

export default function AppHeader() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, role, entitlements } = useAuth();
  const identity = user?.name || user?.email || 'Signed-in user';
  const [notifications, setNotifications] = useState([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState('');
  const [notificationError, setNotificationError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('irid-theme') === 'dark');
  const headerRef = useRef(null);
  const groups = useMemo(() => NAV_GROUPS.map((group) => {
    const permitted = allowedItems(group, role, entitlements);
    return {
      ...group,
      items: group.label === 'Home'
        ? [{ to: '/welcome', label: 'Welcome', Icon: Home, roles: ALL_ROLES }, ...permitted]
        : permitted,
    };
  }).filter((group) => group.items.length), [role, entitlements]);
  const currentItem = groups.flatMap((group) => group.items.map((item) => ({ ...item, groupLabel: group.label })))
    .find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));

  useEffect(() => {
    setOpenMenu('');
    setNotificationOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!openMenu && !notificationOpen) return undefined;
    const closeOnOutside = (event) => {
      if (!headerRef.current?.contains(event.target)) {
        setOpenMenu('');
        setNotificationOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setOpenMenu('');
        setNotificationOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openMenu, notificationOpen]);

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
    return () => { mounted = false; clearInterval(timer); };
  }, []);

  const unreadCount = notifications.filter((item) => !item.readAt).length;
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('irid-theme', dark ? 'dark' : 'light');
  }, [dark]);

  return <header ref={headerRef} className="fixed inset-x-0 top-0 z-40 hidden h-16 items-center justify-between border-b border-border-subtle bg-background px-md lg:left-52 lg:flex xl:px-lg">
    <div className="mr-sm flex shrink-0 items-center gap-xs border-r border-border-subtle pr-sm">
      <button type="button" onClick={() => navigate(-1)} className="inline-flex min-h-[44px] items-center gap-xs rounded-md px-sm text-body-sm font-semibold text-on-surface-variant hover:bg-surface-hover hover:text-on-surface" aria-label="Go back to the previous page" title="Back"><ArrowLeft className="h-4 w-4" aria-hidden="true" /><span className="hidden 2xl:inline">Back</span></button>
      {currentItem && <div className="max-w-32" aria-label="Breadcrumb" role="navigation"><p className="truncate text-[10px] font-semibold uppercase tracking-wider text-on-surface-muted">{currentItem.groupLabel}</p><p aria-current="page" className="truncate text-xs font-semibold text-on-surface">{currentItem.roleLabels?.[role] || currentItem.label}</p></div>}
    </div>
    <nav aria-label="Primary workspace navigation" className="hidden 2xl:flex min-w-0 flex-1 items-center">
      {groups.map((group) => {
        const items = group.items;
        const active = items.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
        const menuOpen = openMenu === group.label;
        const menuId = `header-menu-${group.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        return <div key={group.label} onMouseEnter={() => { setNotificationOpen(false); setOpenMenu(group.label); }} onMouseLeave={() => setOpenMenu((current) => current === group.label ? '' : current)} className="relative flex min-w-0 flex-1 justify-center px-0.5">
          <button type="button" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuId} onClick={() => { setNotificationOpen(false); setOpenMenu((current) => current === group.label ? '' : group.label); }} className={`inline-flex min-h-[44px] w-full items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 text-[11px] font-semibold transition-colors xl:px-2 xl:text-[12px] 2xl:text-body-sm ${active || menuOpen ? 'bg-primary-soft text-primary' : 'text-on-surface-variant hover:bg-surface-hover hover:text-on-surface'}`}>
            {group.label}<ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true"/>
          </button>
          {menuOpen && <div id={menuId} role="menu" aria-label={`${group.label} features`} className={`absolute top-full z-50 w-72 rounded-xl border border-border-subtle bg-surface-elevated p-xs shadow-level-3 ${group.label === 'Home' ? 'left-0' : 'left-1/2 -translate-x-1/2'}`}>
            <p className="px-sm pb-xs pt-sm text-label-sm uppercase tracking-wider text-on-surface-muted">{group.label}</p>
            {items.map(({ to, label, roleLabels, Icon }) => {
              const resolvedLabel = roleLabels?.[role] || label;
              const itemActive = pathname === to || pathname.startsWith(`${to}/`);
              return <Link key={`${group.label}-${to}`} role="menuitem" to={to} onClick={() => setOpenMenu('')} className={`flex min-h-[48px] items-center gap-sm rounded-lg px-sm py-sm text-body-sm font-semibold ${itemActive ? 'bg-primary-soft text-primary' : 'hover:bg-surface-hover'}`}>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-surface-base text-primary"><Icon className="h-4 w-4" aria-hidden="true"/></span>{resolvedLabel}
              </Link>;
            })}
          </div>}
        </div>;
      })}
    </nav>

    <div className="ml-md flex shrink-0 items-center gap-xs xl:gap-sm">
      <button type="button" onClick={() => setDark((value) => !value)} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>{dark ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}</button>
      <div className="relative"><button type="button" onClick={() => { setOpenMenu(''); setNotificationOpen((value) => !value); }} aria-expanded={notificationOpen} aria-haspopup="dialog" aria-label={`${unreadCount} unread notifications`} className="relative grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover"><Bell className="h-5 w-5" aria-hidden="true" />{unreadCount > 0 && <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-status-error px-1 text-center text-[10px] font-bold leading-[18px] text-white" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}</button>
        {notificationOpen && <div className="absolute right-0 top-12 w-80 rounded-lg border border-border-subtle bg-surface-elevated p-sm shadow-level-2" role="dialog" aria-label="Notifications"><div className="flex items-center justify-between px-sm py-xs"><p className="text-label-md">Notifications</p><span className="text-caption text-on-surface-muted">{unreadCount} unread</span></div>{notificationError && <p role="status" className="mx-sm mb-sm rounded-md bg-status-warning-bg p-sm text-caption">{notificationError}</p>}{notifications.length ? notifications.slice(0, 5).map((item) => { const body = <><p className={item.readAt ? 'text-on-surface-variant' : 'font-semibold'}>{item.message}</p><p className="mt-xs text-caption text-on-surface-muted">{new Date(item.createdAt).toLocaleString()}</p></>; const target = NOTIFICATION_LINKS[item.kind]; return target ? <Link key={item.id} to={target} onClick={() => setNotificationOpen(false)} className="block border-t border-border-subtle px-sm py-sm text-body-sm hover:bg-surface-hover">{body}</Link> : <div key={item.id} className="border-t border-border-subtle px-sm py-sm text-body-sm">{body}</div>; }) : <p className="px-sm py-md text-body-sm text-on-surface-muted">No notifications.</p>}<Link to="/announcements" onClick={() => setNotificationOpen(false)} className="mt-xs block min-h-[40px] rounded-md px-sm py-sm text-center text-body-sm font-semibold text-primary hover:bg-surface-hover">View announcements</Link></div>}
      </div>
      <div className="hidden items-center gap-xs rounded-md bg-secondary-soft px-sm py-xs text-caption font-semibold text-secondary 2xl:flex"><ShieldCheck className="h-4 w-4" aria-hidden="true"/>Protected session</div>
      <div className="hidden max-w-40 border-l border-border-subtle pl-sm text-right xl:block"><p className="truncate text-body-sm font-medium">{identity}</p><p className="text-caption capitalize text-on-surface-muted">{role?.replaceAll('_', ' ')}</p></div>
    </div>
  </header>;
}
