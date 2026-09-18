import React, { useEffect, useState } from 'react';
import { Bell, ShieldCheck } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';

const TITLES = {
  '/dashboard': 'Overview',
  '/live': 'Camera check-in',
  '/recognize': 'Image verification',
  '/enroll': 'Face enrollment',
  '/bulk-enroll': 'Bulk enrollment',
  '/logs': 'Entry logs',
  '/entities': 'Students & faculty',
  '/administration': 'Administration',
  '/teaching': 'My teaching schedule',
  '/gradebook': 'Assessments', '/obe':'Outcome based education', '/attendance-reports':'Attendance reports',
  '/announcements': 'Announcements',
  '/attendance': 'Attendance',
  '/reports': 'Recognition report',
};

export default function AppHeader() {
  const { pathname } = useLocation();
  const { user, role } = useAuth();
  const title = TITLES[pathname] || 'Biometric operations';
  const identity = user?.name || user?.email || 'Signed-in user';
  const [notifications, setNotifications] = useState([]);
  const [open, setOpen] = useState(false);
  
  useEffect(() => {
    let mounted = true;
    const fetchNotifs = () => {
      managementApi.notifications()
        .then((data) => {
          if (mounted) setNotifications(data.notifications || []);
        })
        .catch(() => {});
    };
    fetchNotifs();
    const timer = setInterval(fetchNotifs, 30000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <header className="fixed inset-x-0 top-0 z-40 hidden h-16 items-center justify-between border-b border-border-subtle bg-surface-elevated px-xl lg:left-64 lg:flex">
      <div>
        <p className="text-label-sm uppercase tracking-wider text-secondary">Operations console</p>
        <p className="text-body-md font-semibold text-on-surface" aria-current="page">{title}</p>
      </div>
      <div className="flex items-center gap-md">
        <div className="relative"><button type="button" onClick={()=>setOpen(!open)} aria-expanded={open} aria-haspopup="true" aria-label={`${notifications.filter((item)=>!item.readAt).length} notifications`} className="relative grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover"><Bell className="h-5 w-5" aria-hidden="true"/>{notifications.some((item)=>!item.readAt)&&<span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-status-error"/>}</button>{open&&<div className="absolute right-0 top-12 w-80 rounded-lg border border-border-subtle bg-surface-elevated p-sm shadow-level-2"><p className="px-sm py-xs text-label-md">Notifications</p>{notifications.length?notifications.slice(0,5).map((item)=><div key={item.id} className="border-t border-border-subtle px-sm py-sm text-body-sm"><p>{item.message}</p><p className="mt-xs text-caption text-on-surface-muted">{new Date(item.createdAt).toLocaleString()}</p></div>):<p className="px-sm py-md text-body-sm text-on-surface-muted">No notifications.</p>}<Link to="/announcements" onClick={()=>setOpen(false)} className="mt-xs block min-h-[40px] rounded-md px-sm py-sm text-center text-body-sm font-semibold text-primary hover:bg-surface-hover">View all announcements</Link></div>}</div>
        <div className="flex items-center gap-xs rounded-md bg-secondary-soft px-sm py-xs text-caption font-semibold text-secondary">
          <ShieldCheck aria-hidden="true" className="h-4 w-4" />
          Protected session
        </div>
        <div className="border-l border-border-subtle pl-md text-right">
          <p className="max-w-52 truncate text-body-sm font-medium text-on-surface">{identity}</p>
          <p className="text-caption capitalize text-on-surface-muted">{role}</p>
        </div>
      </div>
    </header>
  );
}
