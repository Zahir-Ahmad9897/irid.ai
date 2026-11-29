import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, WifiOff, AlertTriangle } from 'lucide-react';
import { Button, Feedback } from './ledger.jsx';

/* ────────────────────────────────────────────────────────────────────
 * Toast notification center — stackable, auto-dismissing, ARIA live.
 * ──────────────────────────────────────────────────────────────────── */
const ToastContext = createContext(null);
let toastSeq = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((t) => t.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (message, type = 'info', duration = 5000) => {
      const id = ++toastSeq;
      setToasts((t) => [...t, { id, message, type }]);
      if (duration) setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss]
  );

  const api = useMemo(
    () => ({
      push,
      dismiss,
      success: (msg, d) => push(msg, 'success', d),
      error: (msg, d) => push(msg, 'error', d ?? 7000),
      info: (msg, d) => push(msg, 'info', d),
    }),
    [push, dismiss]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div
          className="ledger-notifications"
          role="region"
          aria-label="Notifications"
        >
          {toasts.map(toast => (
            <Feedback key={toast.id} tone={toast.type} toast dismissLabel="Dismiss notification" onDismiss={() => dismiss(toast.id)}>
              {toast.message}
            </Feedback>
          ))}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

/* ────────────────────────────────────────────────────────────────────
 * Global "Network Disconnected" banner
 * ──────────────────────────────────────────────────────────────────── */
export function NetworkBanner() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const readState = () => ({
    online: navigator.onLine,
    constrained: Boolean(connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType)),
  });
  const [network, setNetwork] = useState(readState);

  useEffect(() => {
    const update = () => setNetwork(readState());
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    connection?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      connection?.removeEventListener?.('change', update);
    };
  }, []);

  if (network.online && !network.constrained) return null;
  const offline = !network.online;

  return (
    <div
      role={offline ? 'alert' : 'status'}
      className={`fixed left-0 right-0 top-0 z-[200] flex items-center justify-center gap-sm px-md py-2 text-body-sm font-semibold ${offline ? 'bg-status-error text-white' : 'border-b border-status-warning-border bg-status-warning-bg text-on-surface'}`}
    >
      <WifiOff className="h-4 w-4" aria-hidden="true" />
      {offline
        ? 'Network disconnected — unsent changes are not saved. Keep this page open and retry when connected.'
        : 'Low-bandwidth connection detected — live video and large exports may be slower. Use manual attendance if the camera workflow is interrupted.'}
    </div>
  );
}

export function Dialog({ open, onClose, title, children, footer, size = 'md' }) {
  const ref = useRef(null);
  const titleId = React.useId();
  const backdropPressed = useRef(false);

  useEffect(() => {
    if (!open) return undefined;
    const dialog = ref.current;
    const previousFocus = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`ledger-dialog ledger-dialog--${size}`}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }}
      onClick={event => {
        if (backdropPressed.current && event.target === event.currentTarget) onClose();
        backdropPressed.current = false;
      }}
    >
      {open && (
        <div className="ledger-dialog-content">
          <div className="ledger-dialog-header">
            <h2 id={titleId}>{title}</h2>
            <button type="button" onClick={onClose} className="ledger-icon-button" aria-label="Close dialog">
              <X aria-hidden="true" />
            </button>
          </div>
          <div>{children}</div>
          {footer && <div className="ledger-dialog-footer">{footer}</div>}
        </div>
      )}
    </dialog>,
    document.body
  );
}

export { Dialog as Modal };

/**
 * Destructive-action confirmation modal (Fitts's Law: large, clearly
 * separated confirm/cancel targets).
 */
export function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel = 'Delete', busy = false }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" busy={busy} onClick={onConfirm}>
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-sm">
        <AlertTriangle className="w-5 h-5 text-status-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-body-sm text-on-surface-variant">{message}</p>
      </div>
    </Dialog>
  );
}

/* ────────────────────────────────────────────────────────────────────
 * Skeleton loaders
 * ──────────────────────────────────────────────────────────────────── */
export function Skeleton({ className = '' }) {
  return <div aria-hidden="true" className={`ledger-skeleton animate-pulse ${className}`} />;
}

export function SkeletonRow({ cols = 4 }) {
  return (
    <tr aria-hidden="true">
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} className="px-md py-sm">
          <Skeleton className="h-4 w-full" />
        </td>
      ))}
    </tr>
  );
}

export function SkeletonCard() {
  return (
    <div className="flat-card p-lg space-y-sm" role="status">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-5 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}
