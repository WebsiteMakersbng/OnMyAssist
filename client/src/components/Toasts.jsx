import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { t, useLocale } from '../i18n.js';

// Stacked success toasts (AUD-069). Every pushed event stays visible
// (~6s, paused while hovered/dismissed manually) instead of draining
// one at a time; errors stay inline at their source as before. A toast
// may carry a link ({ to } route or { href } URL) to its request/job.

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);

  const push = useCallback((toast) => {
    counter.current += 1;
    const id = toast.id ?? `toast-${Date.now()}-${counter.current}`;
    setToasts((current) => [...current.filter((item) => item.id !== id), { ...toast, id }]);
    return id;
  }, []);

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  return { toasts, push, dismiss };
}

function ToastItem({ toast, onDismiss }) {
  useLocale();
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (hovered) return undefined;
    const timer = setTimeout(() => onDismiss(toast.id), 6000);
    return () => clearTimeout(timer);
  }, [hovered, toast.id, onDismiss]);

  return (
    <div
      className="toast-item"
      role="status"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <span className="toast-item__message">{toast.message}</span>
      {toast.to && (
        <Link className="toast-item__link" to={toast.to} onClick={() => onDismiss(toast.id)}>
          {toast.linkLabel || t('common.view')}
        </Link>
      )}
      {toast.href && (
        <a className="toast-item__link" href={toast.href} target="_blank" rel="noreferrer">
          {toast.linkLabel || t('common.view')}
        </a>
      )}
      <button
        type="button"
        className="toast-item__dismiss"
        aria-label={t('common.dismissNotification')}
        onClick={() => onDismiss(toast.id)}
      >
        ×
      </button>
    </div>
  );
}

export default function Toasts({ toasts, onDismiss }) {
  if (!toasts?.length) return null;
  return (
    <div className="toasts">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
