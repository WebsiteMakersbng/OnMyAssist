import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { DEMO_ACCOUNTS } from '../auth/demoAccounts.js';

// Customer sign-in shown over the booking page, so the filled form is never lost.
export default function LoginDialog({ serviceName, onSignedIn, onClose }) {
  const ref = useRef(null);
  const { user, signIn } = useAuth();
  const [form, setForm] = useState(() => ({ ...DEMO_ACCOUNTS.customer }));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const closed = useRef(false);

  useEffect(() => {
    if (!ref.current.open) ref.current.showModal();
  }, []);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ role: 'customer', username: form.username, password: form.password })
      });
      // The visitor closed the dialog while we were waiting: do not send the booking.
      if (closed.current) return;
      signIn({ token: result.token, user: result.user });
      onSignedIn(result.token);
    } catch (submitError) {
      setError(submitError.details ? Object.values(submitError.details)[0] : submitError.message);
      setPending(false);
    }
  }

  function close() {
    closed.current = true;
    onClose();
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="login-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <button type="button" className="dialog__close" onClick={close} aria-label="Close">
        ✕
      </button>
      <h2 id="login-dialog-title">Sign in to send your request</h2>
      <p className="muted">
        Your {serviceName} details are saved on this page. They are sent as soon as you sign in.
      </p>
      {user && user.role !== 'customer' && (
        <p className="dialog__note">
          You are signed in as {user.role}. Bookings need a customer account.
        </p>
      )}

      <form onSubmit={handleSubmit}>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="field">
          <label htmlFor="dialog-username">Username</label>
          <input
            id="dialog-username"
            autoComplete="username"
            value={form.username}
            onChange={update('username')}
            required
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="dialog-password">Password</label>
          <input
            id="dialog-password"
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={update('password')}
            required
          />
        </div>
        <button type="submit" className="btn btn--block btn--large" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in and send request'}
        </button>
      </form>
    </dialog>
  );
}
