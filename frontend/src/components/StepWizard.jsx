import React, { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';

/**
 * One-step-at-a-time flow with a step bar and Back / Next.
 *
 * Every step stays mounted (inactive steps are `hidden`), so typed values,
 * unsaved drafts and running jobs survive navigation. A step with a `blocker`
 * message cannot be passed with Next or by jumping ahead in the step bar.
 */
export default function StepWizard({ steps, index, onIndexChange, label }) {
  const headingRef = useRef(null);
  const mounted = useRef(false);
  const current = Math.max(0, Math.min(index, steps.length - 1));
  const step = steps[current];
  const next = steps[current + 1];

  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    headingRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    headingRef.current?.focus({ preventScroll: true });
  }, [current]);

  const compactTitles = steps.length > 7;
  const canReach = (target) => target <= current || steps.slice(current, target).every((item) => !item.blocker);
  const go = (target) => { if (target >= 0 && target < steps.length && canReach(target)) onIndexChange(target); };

  return (
    <div className="space-y-md">
      <nav aria-label={label}>
        <ol className="flex gap-xs overflow-x-auto pb-xs">
          {steps.map((item, itemIndex) => {
            const needsAttention = Boolean(item.issue || item.blocker);
            const done = itemIndex < current && !needsAttention;
            const flagged = itemIndex !== current && needsAttention;
            const active = itemIndex === current;
            return (
              <li key={item.id} className={compactTitles && !active ? 'shrink-0' : 'min-w-0 flex-1'}>
                <button type="button" onClick={() => go(itemIndex)} disabled={!canReach(itemIndex)}
                  aria-current={active ? 'step' : undefined} title={item.title}
                  className={`flex min-h-[44px] w-full items-center gap-xs rounded-md border px-sm text-left text-caption disabled:cursor-not-allowed disabled:opacity-50 ${active ? 'border-primary bg-primary-soft font-semibold text-on-surface' : 'border-border-subtle text-on-surface-muted hover:bg-surface-hover'}`}>
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-caption font-semibold ${flagged ? 'border-2 border-status-warning text-status-warning' : active || done ? 'bg-primary text-on-primary' : 'border border-border-subtle'}`} aria-hidden="true">
                    {flagged ? '!' : done ? <Check className="h-3.5 w-3.5" /> : itemIndex + 1}
                  </span>
                  {/* Long flows show only the current title so the bar stays one row. */}
                  <span className={`truncate ${active || compactTitles === false ? 'hidden md:inline' : 'hidden'}`}>{item.title}</span>
                  <span className="sr-only">{`Step ${itemIndex + 1}: ${item.title}${flagged ? ' (needs attention)' : done ? ' (complete)' : ''}`}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div>
        <p className="text-caption font-semibold uppercase tracking-wider text-primary">Step {current + 1} of {steps.length}</p>
        <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-24 text-headline-md outline-none">{step.title}</h2>
        {step.description && <p className="mt-xs text-body-sm text-on-surface-muted">{step.description}</p>}
      </div>
      {steps.map((item, itemIndex) => (
        <div key={item.id} hidden={itemIndex !== current} className="space-y-md">{item.content}</div>
      ))}
      <div className="flex flex-wrap items-center gap-sm border-t border-border-subtle pt-md">
        <button type="button" onClick={() => go(current - 1)} disabled={current === 0}
          className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md disabled:opacity-50">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back
        </button>
        {next && (
          <button type="button" onClick={() => go(current + 1)} disabled={Boolean(step.blocker)}
            aria-describedby={step.blocker ? 'wizard-blocker' : undefined}
            className="btn-primary ml-auto inline-flex min-h-[44px] items-center gap-xs rounded-md px-lg disabled:opacity-50">
            Next: {next.title}<ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {step.blocker && <p id="wizard-blocker" role="status" className={`w-full text-right text-caption ${step.blockerTone === 'info' ? 'text-on-surface-muted' : 'font-semibold text-status-error'}`}>{step.blocker}</p>}
      </div>
    </div>
  );
}
