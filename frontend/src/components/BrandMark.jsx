import React from 'react';

export const BRAND_NAME = 'SSMS';
export const BRAND_FULL_NAME = 'Smart Security & Management System';

// The SSMS badge logo (frontend/public/ssms-logo.png).
export function BrandMark({ className = 'h-10 w-10', title }) {
  return <img src="/ssms-logo.png" alt={title || ''} aria-hidden={title ? undefined : true} className={`${className} rounded-full object-cover`} />;
}

const SUBTITLE_STYLE = 'block truncate text-[10px] font-semibold uppercase tracking-[.12em] text-on-surface-muted';

export function BrandLockup({ markClassName = 'h-10 w-10', showFullName = true, nameClassName = 'text-lg', subtitleClassName = SUBTITLE_STYLE }) {
  return (
    <span className="flex min-w-0 items-center gap-sm">
      <BrandMark className={`${markClassName} shrink-0`} />
      <span className="min-w-0">
        <strong className={`brand-wordmark block font-bold leading-5 tracking-[.06em] text-on-surface ${nameClassName}`}>{BRAND_NAME}</strong>
        {showFullName && <span className={subtitleClassName}>{BRAND_FULL_NAME}</span>}
      </span>
    </span>
  );
}
