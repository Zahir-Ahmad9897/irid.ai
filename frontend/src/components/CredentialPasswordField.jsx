import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function CredentialPasswordField({
  id,
  name = 'password',
  label = 'Initial password (12+ characters)',
  value,
  onChange,
  required = true,
  autoComplete = 'new-password',
  minLength,
  ariaDescribedBy,
  invalid = false,
  className = 'w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md',
}) {
  const [visible, setVisible] = useState(false);
  const labelId = `${id || name}-label`;

  return <label className="space-y-xs text-label-md text-on-surface">
    <span id={labelId}>{label}</span>
    <span className="relative block">
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        value={value || ''}
        onChange={onChange}
        required={required}
        autoComplete={autoComplete}
        minLength={minLength}
        aria-labelledby={labelId}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        className={`${className} pr-12`}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        className="absolute inset-y-0 right-0 min-w-[44px] grid place-items-center text-on-surface-muted hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-primary rounded-r-md"
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="w-5 h-5" aria-hidden="true" /> : <Eye className="w-5 h-5" aria-hidden="true" />}
      </button>
    </span>
  </label>;
}
