import React, { useId, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, FileText, Info, Loader2, RotateCcw, X } from 'lucide-react';

const tones = {
  neutral: FileText,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: AlertCircle,
  info: Info,
};

const states = {
  draft: ['Draft', 'neutral', FileText],
  approved: ['Approved', 'success', CheckCircle2],
  reopened: ['Reopened', 'warning', RotateCcw],
};

export function Button({ variant = 'primary', busy = false, disabled, type = 'button', className = '', children, ...props }) {
  return (
    <button {...props} type={type} disabled={disabled || busy} aria-busy={busy || undefined}
      className={`ledger-button ledger-button--${variant} ${className}`}>
      {busy && <Loader2 className="ledger-spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

function Control({ element: Element, label, hideLabel, hint, error, id, className = '', ...props }) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const description = [props['aria-describedby'], hint && `${controlId}-hint`, error && `${controlId}-error`].filter(Boolean).join(' ');
  return (
    <div className={`ledger-field ${className}`}>
      <label htmlFor={controlId} className={hideLabel ? 'sr-only' : undefined}>
        {label}{props.required && <span aria-hidden="true"> *</span>}
      </label>
      <Element {...props} id={controlId} className="ledger-control"
        aria-invalid={error ? true : props['aria-invalid']} aria-describedby={description || undefined} />
      {hint && <span id={`${controlId}-hint`} className="ledger-hint">{hint}</span>}
      {error && <span id={`${controlId}-error`} className="ledger-error">{error}</span>}
    </div>
  );
}

export function Field({ multiline = false, ...props }) {
  return <Control {...props} element={multiline ? 'textarea' : 'input'} />;
}

export function Select(props) {
  return <Control {...props} element="select" />;
}

export function Table({ caption, hideCaption = false, density = 'standard', className = '', children, ...props }) {
  const captionId = useId();
  return (
    <div {...props} className={`ledger-table-scroll ${className}`} tabIndex={0} role="region" aria-labelledby={captionId}>
      <table className={`ledger-table ledger-table--${density}`}>
        <caption id={captionId} className={hideCaption ? 'sr-only' : undefined}>{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export function Tabs({ label, items, defaultValue }) {
  const id = useId();
  const first = items.find(item => !item.disabled)?.value;
  const [selected, setSelected] = useState(defaultValue);
  const [focused, setFocused] = useState(defaultValue);
  const refs = useRef([]);
  const active = items.some(item => item.value === selected && !item.disabled) ? selected : first;
  const tabStop = items.some(item => item.value === focused && !item.disabled) ? focused : active;

  function moveFocus(event, index) {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const previous = rtl ? 'ArrowRight' : 'ArrowLeft';
    const next = rtl ? 'ArrowLeft' : 'ArrowRight';
    if (![previous, next, 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const enabled = items.flatMap((item, i) => item.disabled ? [] : [i]);
    const position = enabled.indexOf(index);
    const offset = event.key === previous ? -1 : 1;
    let target = enabled[(position + offset + enabled.length) % enabled.length];
    if (event.key === 'Home') target = enabled[0];
    if (event.key === 'End') target = enabled.at(-1);
    refs.current[target]?.focus();
  }

  return (
    <div>
      <div className="ledger-tabs" role="tablist" aria-label={label}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(active);
        }}>
        {items.map(({ value, label: tabLabel, disabled }, index) => (
          <button key={value} type="button" role="tab" id={`${id}-tab-${index}`}
            ref={node => { refs.current[index] = node; }}
            aria-controls={`${id}-panel-${index}`} aria-selected={active === value}
            tabIndex={tabStop === value ? 0 : -1} disabled={disabled}
            onFocus={() => setFocused(value)} onClick={() => setSelected(value)}
            onKeyDown={event => moveFocus(event, index)}>
            {tabLabel}
          </button>
        ))}
      </div>
      {items.map(({ value, panel }, index) => (
        <div key={value} className="ledger-tab-panel" id={`${id}-panel-${index}`} role="tabpanel"
          tabIndex={0} aria-labelledby={`${id}-tab-${index}`} hidden={active !== value}>
          {panel}
        </div>
      ))}
    </div>
  );
}

export function Badge({ tone = 'neutral', icon, children }) {
  const Icon = icon || tones[tone] || Info;
  return <span className={`ledger-badge ledger-tone--${tone}`}><Icon aria-hidden="true" />{children}</span>;
}

export function StateStamp({ state }) {
  const [label, tone, Icon] = states[state] || [state, 'neutral', FileText];
  return <Badge tone={tone} icon={Icon}>{label}</Badge>;
}

export function Feedback({ tone = 'info', children, onDismiss, dismissLabel = 'Dismiss', toast = false }) {
  const Icon = tones[tone] || Info;
  return (
    <div className={`ledger-feedback ledger-tone--${tone}${toast ? ' ledger-toast' : ''}`}>
      <Icon aria-hidden="true" />
      <p role={tone === 'error' && !toast ? 'alert' : 'status'}>{children}</p>
      {onDismiss && (
        <button type="button" className="ledger-icon-button" onClick={onDismiss} aria-label={dismissLabel}>
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="ledger-empty">
      <p className="ledger-empty-title">{title}</p>
      {description && <p>{description}</p>}
      {action && <div>{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, annotation, actions }) {
  return (
    <header className="ledger-page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
        {annotation && <p className="ledger-annotation">{annotation}</p>}
      </div>
      {actions && <div className="ledger-actions">{actions}</div>}
    </header>
  );
}
