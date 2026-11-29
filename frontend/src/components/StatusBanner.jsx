import React from 'react';
import { Feedback } from './ledger.jsx';

/** Inline feedback shown in the workflow that triggered it. */
export default function StatusBanner({ type = 'info', message, onDismiss }) {
  if (!message) return null;
  return <Feedback tone={type} onDismiss={onDismiss}>{message}</Feedback>;
}
