import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { DEMO_ACCOUNTS } from '../auth/demoAccounts.js';
import { customerCreateErrors } from '../../../shared/account.mjs';

const EMPTY_CREATE = { name: '', mobile: '', email: '', password: '' };

function firstError(details) {
  return details ? Object.values(details)[0] : '';
}

// Customer sign-in shown over the booking page. In entry mode it gates the whole
// booking form and closing it leaves for Services; otherwise it appears before a
// request is sent and closing it keeps the filled form.
export default function LoginDialog({ serviceName, onSignedIn, onClose, mode = 'send' }) {
  const ref = useRef(null);
  const { user, signIn } = useAuth();
  const [view, setView] = useState('signIn');
  const [form, setForm] = useState(() => ({ ...DEMO_ACCOUNTS.customer }));
  const [create, setCreate] = useState(EMPTY_CREATE);
  const [error, setError] = useState('');
  const [details, setDetails] = useState(null);
  const [pending, setPending] = useState(false);
  const closed = useRef(false);
  // Another tab switching accounts changes this too, so a late result can be refused.
  const account = useRef(user);
  account.current = user;
  const entry = mode === 'entry';
  const creating = view === 'create';

  useEffect(() => {
    if (!ref.current.open) ref.current.showModal();
    ref.current.querySelector('input')?.focus();
  }, []);

  useEffect(() => {
    if (!ref.current) return;
    const field = ref.current.querySelector(
      creating ? '#dialog-name' : '#dialog-identifier'
    );
    field?.focus();
  }, [creating]);

  function clearFieldError(key) {
    setDetails((current) => {
      if (!current?.[key]) return current;
      const next = { ...current };
      delete next[key];
      return Object.keys(next).length ? next : null;
    });
  }

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    clearFieldError(field === 'username' ? 'identifier' : field);
  };

  const updateCreate = (field) => (event) => {
    setCreate((current) => ({ ...current, [field]: event.target.value }));
    clearFieldError(field);
  };

  function showFailure(submitError) {
    setError(submitError.details ? firstError(submitError.details) : submitError.message);
    setDetails(submitError.details || null);
    setPending(false);
  }

  // Sign in result applies only while this dialog still owns the still signed out session.
  function applySession(result) {
    signIn({ token: result.token, user: result.user });
    onSignedIn(result.token, result.user);
  }

  async function handleSignIn(event) {
    event.preventDefault();
    const ownerAtStart = account.current?.id ?? null;
    setPending(true);
    setError('');
    setDetails(null);
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ role: 'customer', identifier: form.username, password: form.password })
      });
      // The visitor closed the dialog while we were waiting: do not send the booking.
      if (closed.current) return;
      if ((account.current?.id ?? null) !== ownerAtStart) return;
      applySession(result);
    } catch (submitError) {
      if (closed.current) return;
      showFailure(submitError);
    }
  }

  async function handleCreate(event) {
    event.preventDefault();
    const { details: fieldErrors } = customerCreateErrors(create);
    if (Object.keys(fieldErrors).length) {
      setError(firstError(fieldErrors));
      setDetails(fieldErrors);
      return;
    }
    const ownerAtStart = account.current?.id ?? null;
    setPending(true);
    setError('');
    setDetails(null);
    try {
      const result = await api('/auth/register', {
        method: 'POST',
        body: JSON.stringify(create)
      });
      if (closed.current) return;
      // Another session became active while we waited: never replace it.
      if ((account.current?.id ?? null) !== ownerAtStart) return;
      applySession(result);
    } catch (submitError) {
      if (closed.current) return;
      showFailure(submitError);
    }
  }

  function close() {
    closed.current = true;
    onClose();
  }

  function switchView(next) {
    setView(next);
    setError('');
    setDetails(null);
    setPending(false);
  }

  const fieldError = (field) => details?.[field];
  const fieldProps = (field) => ({
    'data-invalid': fieldError(field) ? 'true' : 'false'
  });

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
      <button type="button" className="dialog__close" onClick={close} aria-label={entry ? 'Close and go to Services' : 'Close'}>
        ✕
      </button>
      <h2 id="login-dialog-title">
        {creating
          ? 'Sign up'
          : entry ? 'Sign in to book' : 'Sign in to send your request'}
      </h2>
      <p className="muted">
        {creating
          ? 'Create your customer account to keep this booking and find it again later.'
          : entry
            ? 'Your bookings and saved contacts follow your customer account. Sign in to continue where you left off.'
            : `Your ${serviceName} details are saved on this page. They are sent as soon as you sign in.`}
      </p>
      {!creating && user && user.role !== 'customer' && (
        <p className="dialog__note">
          You are signed in as {user.role}. Bookings need a customer account.
        </p>
      )}

      {!creating && (
        <form onSubmit={handleSignIn}>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="field" {...fieldProps('identifier')}>
            <label htmlFor="dialog-identifier">Mobile, email, or username</label>
            <input
              id="dialog-identifier"
              autoComplete="username"
              value={form.username}
              onChange={update('username')}
              aria-invalid={Boolean(fieldError('identifier'))}
              aria-describedby={fieldError('identifier') ? 'dialog-identifier-error' : undefined}
              required
            />
            {fieldError('identifier') && (
              <p className="field__error" id="dialog-identifier-error">{fieldError('identifier')}</p>
            )}
          </div>
          <div className="field" {...fieldProps('password')}>
            <label htmlFor="dialog-password">Password</label>
            <input
              id="dialog-password"
              type="password"
              autoComplete="current-password"
              value={form.password}
              onChange={update('password')}
              aria-invalid={Boolean(fieldError('password'))}
              aria-describedby={fieldError('password') ? 'dialog-password-error' : undefined}
              required
            />
            {fieldError('password') && (
              <p className="field__error" id="dialog-password-error">{fieldError('password')}</p>
            )}
          </div>
          <button type="submit" className="btn btn--block btn--large" disabled={pending}>
            {pending ? 'Signing in…' : entry ? 'Sign in' : 'Sign in and send request'}
          </button>
          {entry && (
            <button type="button" className="text-link dialog__switch" onClick={() => switchView('create')} disabled={pending}>
              Sign up
            </button>
          )}
        </form>
      )}

      {creating && (
        <form onSubmit={handleCreate}>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="field" {...fieldProps('name')}>
            <label htmlFor="dialog-name">Full name</label>
            <input
              id="dialog-name"
              autoComplete="name"
              maxLength={120}
              value={create.name}
              onChange={updateCreate('name')}
              aria-invalid={Boolean(fieldError('name'))}
              aria-describedby={fieldError('name') ? 'dialog-name-error' : undefined}
              required
            />
            {fieldError('name') && <p className="field__error" id="dialog-name-error">{fieldError('name')}</p>}
          </div>
          <div className="field" {...fieldProps('mobile')}>
            <label htmlFor="dialog-mobile">Mobile number</label>
            <input
              id="dialog-mobile"
              type="tel"
              autoComplete="tel"
              maxLength={20}
              value={create.mobile}
              onChange={updateCreate('mobile')}
              aria-invalid={Boolean(fieldError('mobile'))}
              aria-describedby={fieldError('mobile') ? 'dialog-mobile-error' : undefined}
              required
            />
            {fieldError('mobile') && (
              <p className="field__error" id="dialog-mobile-error">{fieldError('mobile')}</p>
            )}
          </div>
          <div className="field" {...fieldProps('email')}>
            <label htmlFor="dialog-email">Email (optional)</label>
            <input
              id="dialog-email"
              type="email"
              autoComplete="email"
              maxLength={190}
              value={create.email}
              onChange={updateCreate('email')}
              aria-invalid={Boolean(fieldError('email'))}
              aria-describedby={fieldError('email') ? 'dialog-email-error' : undefined}
            />
            {fieldError('email') && <p className="field__error" id="dialog-email-error">{fieldError('email')}</p>}
          </div>
          <div className="field" {...fieldProps('password')}>
            <label htmlFor="dialog-new-password">Password</label>
            <input
              id="dialog-new-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={64}
              value={create.password}
              onChange={updateCreate('password')}
              aria-invalid={Boolean(fieldError('password'))}
              aria-describedby={fieldError('password') ? 'dialog-new-password-error' : 'dialog-new-password-hint'}
              required
            />
            {fieldError('password') ? (
              <p className="field__error" id="dialog-new-password-error">{fieldError('password')}</p>
            ) : (
              <p className="hint" id="dialog-new-password-hint">Use at least 8 characters.</p>
            )}
          </div>
          <button type="submit" className="btn btn--block btn--large" disabled={pending}>
            {pending ? 'Signing up…' : 'Sign up'}
          </button>
          <button type="button" className="text-link dialog__switch" onClick={() => switchView('signIn')} disabled={pending}>
            Back to sign in
          </button>
        </form>
      )}
    </dialog>
  );
}
