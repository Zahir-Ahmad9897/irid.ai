import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarRange, ChevronDown, Menu, ScanFace, ShieldCheck, Sparkles, X } from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';

const menus = [
  { label: 'Platform', items: [['Biometric operations', 'Recognition and enrollment with human review.', ScanFace, '/#platform'], ['Academic operations', 'Connected institutional workflows with scoped access.', ShieldCheck, '/#platform']] },
  { label: 'Solutions', items: [['Intelligent timetabling', 'Prepare, validate, generate, edit, and export.', CalendarRange, '/#timetable'], ['Standalone workspace', 'Focused scheduling without unrelated administration.', Sparkles, '/#timetable']] },
];

function Brand() {
  return <span className="flex items-center gap-sm">
    <span className="grid h-10 w-10 place-items-center rounded-full bg-primary text-white" aria-hidden="true"><ScanFace className="h-5 w-5" strokeWidth={1.7} /></span>
    <span><strong className="brand-wordmark block text-lg leading-5 tracking-tight text-on-surface">irid<span className="brand-wordmark-accent text-primary">.ai</span></strong><span className="block text-[10px] font-medium uppercase tracking-[.14em] text-on-surface-muted">Institution intelligence</span></span>
  </span>;
}

export function PublicHeader() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const location = useLocation();

  useEffect(() => setMobileOpen(false), [location.pathname, location.hash]);
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileOpen]);

  return <header className="sticky top-0 z-50 border-b border-border-subtle bg-[#f4f5ed]/95 backdrop-blur-xl" style={{ '--accent-primary': '#e38614', '--accent-primary-hover': '#c8730d', '--accent-primary-soft': 'rgba(227,134,20,.13)', '--accent-secondary': '#cf8121' }}>
    <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-md sm:px-lg">
      <Link to="/" className="flex min-h-[44px] items-center" aria-label="irid.ai home"><Brand /></Link>
      <nav aria-label="Public navigation" className="hidden items-center gap-xs lg:flex">
        <NavLink to="/" className="min-h-[44px] rounded-lg px-md py-3 text-body-sm font-semibold text-on-surface-variant transition hover:bg-surface-hover hover:text-on-surface">Home</NavLink>
        <Link to="/#overview" className="min-h-[44px] rounded-lg px-md py-3 text-body-sm font-semibold text-on-surface-variant transition hover:bg-surface-hover hover:text-on-surface">Overview</Link>
        {menus.map((menu) => <div key={menu.label} className="group relative">
          <button type="button" className="flex min-h-[44px] items-center gap-xs rounded-lg px-md text-body-sm font-semibold text-on-surface-variant transition hover:bg-surface-hover hover:text-on-surface" aria-haspopup="menu">{menu.label}<ChevronDown className="h-4 w-4 transition-transform group-hover:rotate-180 group-focus-within:rotate-180" aria-hidden="true" /></button>
          <div role="menu" aria-label={`${menu.label} links`} className="invisible absolute left-1/2 top-full w-[360px] -translate-x-1/2 translate-y-2 rounded-xl border border-border-subtle bg-surface-elevated p-sm opacity-0 shadow-level-3 transition group-hover:visible group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:visible group-focus-within:translate-y-0 group-focus-within:opacity-100">
            <p className="px-sm pb-xs pt-xs text-[10px] font-semibold uppercase tracking-[.18em] text-on-surface-muted">{menu.label}</p>
            {menu.items.map(([label, help, Icon, to]) => <Link key={label} role="menuitem" to={to} className="flex gap-sm rounded-lg p-md transition hover:bg-surface-hover"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"><Icon className="h-4 w-4" aria-hidden="true" /></span><span><strong className="block text-body-sm">{label}</strong><span className="mt-0.5 block text-caption leading-5 text-on-surface-muted">{help}</span></span></Link>)}
          </div>
        </div>)}
        <Link to="/#security" className="min-h-[44px] rounded-lg px-md py-3 text-body-sm font-semibold text-on-surface-variant transition hover:bg-surface-hover hover:text-on-surface">Trust & security</Link>
      </nav>
      <div className="hidden items-center gap-xs lg:flex"><Link to="/login" className="min-h-[44px] rounded-lg px-md py-3 text-body-sm font-semibold hover:bg-surface-hover">Sign in</Link><Link to="/signup" className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-lg px-md text-body-sm">Request access<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></div>
      <button ref={menuButtonRef} type="button" onClick={() => setMobileOpen((value) => !value)} className="grid h-11 w-11 place-items-center rounded-lg text-on-surface transition hover:bg-surface-hover lg:hidden" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'} aria-controls="public-mobile-navigation" aria-expanded={mobileOpen}>{mobileOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</button>
    </div>
    {mobileOpen && <nav id="public-mobile-navigation" aria-label="Mobile navigation" className="border-t border-border-subtle bg-surface-elevated px-md py-md shadow-level-3 lg:hidden"><div className="mx-auto grid max-w-7xl gap-xs">{[['Home', '/'], ['Overview', '/#overview'], ['Platform', '/#platform'], ['Timetable', '/#timetable'], ['Trust & security', '/#security'], ['Sign in', '/login']].map(([label, to]) => <Link key={label} to={to} className="flex min-h-[48px] items-center justify-between rounded-lg px-md font-semibold hover:bg-surface-hover">{label}<ChevronDown className="h-4 w-4 -rotate-90 text-on-surface-muted" aria-hidden="true" /></Link>)}<Link to="/signup" className="btn-primary mt-sm inline-flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-md">Request access<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></div></nav>}
  </header>;
}

export function PublicFooter() {
  return <footer className="border-t border-border-subtle bg-[#f4f5ed]" style={{ '--accent-primary': '#e38614', '--accent-primary-hover': '#c8730d', '--accent-primary-soft': 'rgba(227,134,20,.13)', '--accent-secondary': '#cf8121' }}>
    <div className="mx-auto grid max-w-7xl gap-xl px-md py-12 sm:px-lg md:grid-cols-[1.5fr_1fr_1fr]">
      <div><Brand /><p className="mt-md max-w-md text-body-sm leading-6 text-on-surface-muted">Privacy-aware identity, academic, and scheduling operations for institutions that value clear controls and accountable decisions.</p><div className="mt-md inline-flex items-center gap-xs rounded-full border border-status-success-border bg-status-success-bg px-sm py-xs text-caption font-semibold text-status-success"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Human control remains in the loop</div></div>
      <div><h2 className="text-label-md uppercase tracking-[.16em] text-on-surface">Platform</h2><div className="mt-md grid gap-sm text-body-sm text-on-surface-muted"><Link className="hover:text-primary" to="/#platform">Identity & academics</Link><Link className="hover:text-primary" to="/#timetable">Timetable intelligence</Link><Link className="hover:text-primary" to="/#security">Trust architecture</Link></div></div>
      <div><h2 className="text-label-md uppercase tracking-[.16em] text-on-surface">Access</h2><div className="mt-md grid gap-sm text-body-sm text-on-surface-muted"><Link className="hover:text-primary" to="/login">Sign in</Link><Link className="hover:text-primary" to="/signup">Request an account</Link><span>Owner-reviewed activation</span></div></div>
    </div>
    <div className="border-t border-border-subtle"><div className="mx-auto flex max-w-7xl flex-col gap-xs px-md py-md text-caption text-on-surface-muted sm:px-lg md:flex-row md:items-center md:justify-between"><span>© {new Date().getFullYear()} irid.ai. All rights reserved.</span><span>Images are processed transiently · Decisions remain reviewable</span></div></div>
  </footer>;
}
