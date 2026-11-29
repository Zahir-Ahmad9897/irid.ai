import React, { useState } from 'react';
import {
  ArrowRight, CalendarCheck2, Check, ClipboardCheck, Database, Eye,
  Fingerprint, Layers3, LockKeyhole, ShieldCheck, Users, Workflow,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

const brand = {
  primary: 'var(--accent-primary)',
  primaryHover: 'var(--accent-primary-hover)',
  secondary: 'var(--on-surface-variant)',
  canvas: 'var(--bg-color)',
  ink: 'var(--on-surface)',
  muted: 'var(--on-surface-variant)',
  border: 'var(--border-subtle)',
}

const capabilities = [
  {
    id: 'identity', label: 'Identity operations', eyebrow: 'Biometric review',
    title: 'Review every match with the right context.',
    body: 'Bring enrollment, recognition, incidents, and audit evidence into one deliberate operator workflow.',
    Icon: Fingerprint,
    points: ['Configured thresholds remain visible', 'Images are handled transiently', 'Final decisions stay with people'],
  },
  {
    id: 'academics', label: 'Academic operations', eyebrow: 'Connected administration',
    title: 'Coordinate people, attendance, and outcomes.',
    body: 'Give each role a focused workspace while institution and department boundaries stay visible.',
    Icon: Users,
    points: ['Role-scoped workspaces', 'Department-aware records', 'Attributable changes'],
  },
  {
    id: 'timetable', label: 'Timetable planning', eyebrow: 'Guided scheduling',
    title: 'Generate a schedule you can still control.',
    body: 'Prepare data, validate constraints, generate, inspect, edit, and export from one clear workspace.',
    Icon: CalendarCheck2,
    points: ['Readiness checks before generation', 'Actionable conflict guidance', 'Editable timetable output'],
  },
];

const safeguards = [
  [LockKeyhole, 'Trusted authorization', 'Protected actions are enforced by server-side roles and subscription scope.'],
  [Eye, 'Honest recognition', 'Similarity results remain subject to acceptance rules and human review.'],
  [Database, 'Privacy-aware processing', 'Uploaded face images are intended for transient processing, not silent storage.'],
  [ClipboardCheck, 'Accountable changes', 'Sensitive identity actions are designed to remain attributable in the audit trail.'],
];

const steps = [
  [Layers3, 'Prepare', 'Add departments, courses, faculty, rooms, and constraints.'],
  [ShieldCheck, 'Validate', 'Resolve missing information and conflicts before generation.'],
  [Workflow, 'Generate', 'Create a constraint-aware timetable with clear progress.'],
  [CalendarCheck2, 'Refine', 'Inspect, edit, save, and export the final schedule.'],
];

function WorkspacePreview({ capability }) {
  const Icon = capability.Icon;
  return <div className="rounded-2xl border bg-surface-elevated p-md shadow-level-1 sm:p-lg" style={{ borderColor: brand.border }}>
    <div className="flex items-center justify-between border-b pb-md" style={{ borderColor: brand.border }}>
      <div className="flex items-center gap-sm"><BrandMark className="h-10 w-10 shrink-0" /><div><p className="text-sm font-semibold" style={{ color: brand.ink }}>SSMS workspace</p><p className="text-xs" style={{ color: brand.muted }}>Protected operator view</p></div></div>
      <span className="text-xs font-semibold" style={{ color: brand.muted }}>Example view</span>
    </div>
    <div className="mt-lg rounded-xl border p-md sm:p-lg" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-base)' }}>
      <div className="flex items-start gap-md"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: 'var(--surface-hover)', color: brand.primary }}><Icon className="h-5 w-5" aria-hidden="true" /></span><div><p className="text-xs font-semibold uppercase tracking-[.14em]" style={{ color: brand.secondary }}>{capability.eyebrow}</p><h3 className="mt-xs text-xl font-semibold leading-7" style={{ color: brand.ink }}>{capability.title}</h3><p className="mt-sm text-sm leading-6" style={{ color: brand.muted }}>{capability.body}</p></div></div>
    </div>
    <div className="mt-md space-y-sm">{capability.points.map((point) => <div key={point} className="flex min-h-[44px] items-center gap-sm rounded-lg border px-md text-sm" style={{ borderColor: brand.border, color: brand.ink }}><Check className="h-4 w-4 shrink-0" style={{ color: brand.primary }} aria-hidden="true" />{point}</div>)}</div>
    <p className="mt-md text-xs leading-5" style={{ color: brand.muted }}>Similarity is shown with the configured threshold—not presented as certainty.</p>
  </div>;
}

export default function LandingPage() {
  const [activeView, setActiveView] = useState('identity');
  const capability = capabilities.find((item) => item.id === activeView) || capabilities[0];

  return <main className="overflow-hidden" style={{ backgroundColor: brand.canvas, color: brand.ink }}>
    <section className="border-b" style={{ borderColor: brand.border }}>
      <div className="mx-auto grid max-w-7xl gap-12 px-md py-16 sm:px-lg sm:py-20 lg:min-h-[620px] lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] lg:items-center lg:gap-16">
        <div>
          <p className="inline-flex items-center gap-xs rounded-full border bg-surface-elevated px-sm py-xs text-xs font-semibold" style={{ borderColor: 'var(--border-subtle)', color: brand.primary }}><ShieldCheck className="h-4 w-4" aria-hidden="true" />Secure institution operations</p>
          <h1 className="mt-lg max-w-2xl text-4xl font-bold leading-[1.12] tracking-[-.025em] sm:text-5xl lg:text-[3.5rem]">Clear control for identity, academics, and scheduling.</h1>
          <p className="mt-lg max-w-xl text-base leading-7" style={{ color: brand.muted }}>A role-aware platform that helps institutions make informed decisions, protect sensitive workflows, and keep people in control.</p>
          <div className="mt-xl flex flex-col gap-sm sm:flex-row"><Link to="/signup" className="inline-flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-lg font-semibold text-[color:var(--on-primary-text)] transition" style={{ backgroundColor: brand.primary }}>Request platform access<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link><Link to="/#platform" className="inline-flex min-h-[48px] items-center justify-center rounded-lg border bg-surface-elevated px-lg font-semibold transition hover:bg-surface-hover" style={{ borderColor: brand.border }}>Explore the platform</Link></div>
          <ul className="mt-xl grid max-w-xl gap-sm border-t pt-lg text-sm sm:grid-cols-3" style={{ borderColor: brand.border, color: brand.muted }}>{['Server-enforced roles', 'Transient image handling', 'Evidence kept for human review'].map((item) => <li key={item} className="flex items-start gap-xs"><Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: brand.primary }} aria-hidden="true" />{item}</li>)}</ul>
        </div>
        <WorkspacePreview capability={capability} />
      </div>
    </section>

    <section id="overview" aria-labelledby="overview-title" className="scroll-mt-24 border-b bg-surface-elevated" style={{ borderColor: brand.border }}>
      <div className="mx-auto max-w-7xl px-md py-16 sm:px-lg lg:py-20">
        <div className="flex flex-col gap-lg md:flex-row md:items-end md:justify-between">
          <div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>Platform overview</p><h2 id="overview-title" className="mt-sm text-3xl font-bold tracking-tight">Everything your institution needs, in one clear workspace.</h2><p className="mt-md text-base leading-7" style={{ color: brand.muted }}>Choose the area you want to explore. We’ll take you to account setup so your role and institution can be reviewed before access is enabled.</p></div>
          <Link to="/login" className="inline-flex min-h-[44px] shrink-0 items-center gap-sm font-semibold" style={{ color: brand.primary }}>Already have access? Sign in<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
        </div>
        <div className="mt-xl grid gap-md md:grid-cols-3">{capabilities.map(({ id, label, eyebrow, body, Icon }) => <Link key={id} to="/signup" aria-label={`Request access to ${label}`} className="group rounded-xl border p-lg transition hover:-translate-y-0.5 hover:shadow-[0_12px_30px_rgba(66,54,32,.10)]" style={{ borderColor: brand.border, backgroundColor: brand.canvas }}><span className="grid h-11 w-11 place-items-center rounded-xl text-[color:var(--on-primary-text)]" style={{ backgroundColor: brand.primary }}><Icon className="h-5 w-5" aria-hidden="true" /></span><p className="mt-lg text-xs font-semibold uppercase tracking-[.14em]" style={{ color: brand.secondary }}>{eyebrow}</p><h3 className="mt-xs text-xl font-semibold">{label}</h3><p className="mt-sm text-sm leading-6" style={{ color: brand.muted }}>{body}</p><span className="mt-lg inline-flex items-center gap-xs text-sm font-semibold" style={{ color: brand.primary }}>Request access<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" /></span></Link>)}</div>
        <p className="mt-lg text-center text-sm" style={{ color: brand.muted }}>New users request access first. Existing approved users can <Link to="/login" className="font-semibold underline underline-offset-4" style={{ color: brand.primary }}>sign in here</Link>.</p>
      </div>
    </section>

    <section aria-labelledby="principles-title" className="border-b" style={{ borderColor: brand.border }}><div className="mx-auto max-w-7xl px-md py-16 sm:px-lg"><div className="max-w-2xl"><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>Built for responsible operations</p><h2 id="principles-title" className="mt-sm text-3xl font-bold tracking-tight">Simple to use. Clear about what matters.</h2></div><div className="mt-xl grid gap-md md:grid-cols-3">{[
      ['01', 'Precise by design', 'Clear states and visible thresholds support informed decisions.'], ['02', 'Scoped by default', 'Roles reveal only the tools and records relevant to each operator.'], ['03', 'Controlled by people', 'Operators approve access and retain final judgment.'],
    ].map(([number,title,body]) => <article key={number} className="rounded-xl border bg-surface-elevated p-lg" style={{ borderColor: brand.border }}><span className="text-sm font-bold" style={{ color: brand.primary }}>{number}</span><h3 className="mt-md text-xl font-semibold">{title}</h3><p className="mt-sm text-sm leading-6" style={{ color: brand.muted }}>{body}</p></article>)}</div></div></section>

    <section id="platform" aria-labelledby="platform-title" className="scroll-mt-24"><div className="mx-auto max-w-7xl px-md py-16 sm:px-lg lg:py-20"><div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>One operational foundation</p><h2 id="platform-title" className="mt-sm text-3xl font-bold tracking-tight">Focused workspaces with consistent control.</h2><p className="mt-md text-base leading-7" style={{ color: brand.muted }}>Move between identity, academic, and scheduling tasks without losing the boundaries that protect each institution and department.</p></div>
      <div className="mt-xl grid gap-lg lg:grid-cols-[20rem_1fr]"><div className="flex gap-sm overflow-x-auto pb-xs lg:block lg:space-y-sm" role="tablist" aria-label="Platform capabilities">{capabilities.map((item) => { const Icon = item.Icon; const active = item.id === activeView; return <button key={item.id} type="button" role="tab" aria-selected={active} aria-controls="platform-capability" onClick={() => setActiveView(item.id)} className="min-w-[220px] rounded-xl border p-md text-left transition lg:w-full" style={{ borderColor: active ? brand.primary : brand.border, backgroundColor: active ? 'var(--surface-hover)' : '#fff' }}><span className="flex items-center gap-sm"><span className="grid h-10 w-10 place-items-center rounded-lg text-[color:var(--on-primary-text)]" style={{ backgroundColor: active ? brand.primary : brand.secondary }}><Icon className="h-5 w-5" aria-hidden="true" /></span><span><strong className="block text-sm">{item.label}</strong><span className="mt-xs block text-xs" style={{ color: brand.muted }}>{item.eyebrow}</span></span></span></button>; })}</div><div id="platform-capability" role="tabpanel"><WorkspacePreview capability={capability} /></div></div>
    </div></section>

    <section id="timetable" aria-labelledby="timetable-title" className="scroll-mt-24 border-y bg-surface-elevated" style={{ borderColor: brand.border }}><div className="mx-auto grid max-w-7xl gap-xl px-md py-16 sm:px-lg lg:grid-cols-[.9fr_1.1fr] lg:items-center lg:py-20"><div><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>Guided scheduling</p><h2 id="timetable-title" className="mt-sm text-3xl font-bold tracking-tight">From incomplete inputs to an editable timetable.</h2><p className="mt-md text-base leading-7" style={{ color: brand.muted }}>A step-by-step workspace makes readiness visible before generation and keeps every result open to review.</p><Link to="/signup" className="mt-lg inline-flex min-h-[48px] items-center gap-sm rounded-lg px-lg font-semibold text-[color:var(--on-primary-text)]" style={{ backgroundColor: brand.primary }}>Explore timetable access<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></div><ol className="grid gap-sm sm:grid-cols-2">{steps.map(([Icon,title,body],index) => <li key={title} className="rounded-xl border p-md" style={{ borderColor: brand.border, backgroundColor: index === 0 ? 'var(--surface-hover)' : brand.canvas }}><span className="grid h-10 w-10 place-items-center rounded-lg text-[color:var(--on-primary-text)]" style={{ backgroundColor: index === 0 ? brand.primary : brand.secondary }}><Icon className="h-5 w-5" aria-hidden="true" /></span><p className="mt-md text-xs font-semibold uppercase tracking-[.12em]" style={{ color: brand.secondary }}>Step {index + 1}</p><h3 className="mt-xs text-lg font-semibold">{title}</h3><p className="mt-xs text-sm leading-6" style={{ color: brand.muted }}>{body}</p></li>)}</ol></div></section>

    <section id="security" aria-labelledby="security-title" className="scroll-mt-24"><div className="mx-auto max-w-7xl px-md py-16 sm:px-lg lg:py-20"><div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>Trust architecture</p><h2 id="security-title" className="mt-sm text-3xl font-bold tracking-tight">Security is visible in the workflow.</h2><p className="mt-md text-base leading-7" style={{ color: brand.muted }}>Operators see access scope, decision state, and privacy boundaries at the moment they matter.</p></div><div className="mt-xl grid gap-md sm:grid-cols-2 lg:grid-cols-4">{safeguards.map(([Icon,title,body]) => <article key={title} className="rounded-xl border bg-surface-elevated p-lg" style={{ borderColor: brand.border }}><span className="grid h-10 w-10 place-items-center rounded-lg" style={{ backgroundColor: 'var(--surface-hover)', color: brand.primary }}><Icon className="h-5 w-5" aria-hidden="true" /></span><h3 className="mt-md text-lg font-semibold">{title}</h3><p className="mt-sm text-sm leading-6" style={{ color: brand.muted }}>{body}</p></article>)}</div></div></section>

    <section className="border-t" style={{ borderColor: brand.border, backgroundColor: 'var(--surface-hover)' }}><div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-lg px-md py-12 sm:px-lg md:flex-row md:items-center"><div><p className="text-xs font-semibold uppercase tracking-[.16em]" style={{ color: brand.secondary }}>Bring clarity to operations</p><h2 className="mt-xs text-2xl font-bold tracking-tight">Start with the modules your institution needs.</h2></div><div className="flex w-full flex-col gap-sm sm:w-auto sm:flex-row"><Link to="/signup" className="inline-flex min-h-[48px] items-center justify-center gap-sm rounded-lg px-lg font-semibold text-[color:var(--on-primary-text)]" style={{ backgroundColor: brand.primary }}>Request access<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link><Link to="/login" className="inline-flex min-h-[48px] items-center justify-center rounded-lg border bg-surface-elevated px-lg font-semibold" style={{ borderColor: brand.border }}>Sign in</Link></div></div></section>
  </main>;
}
