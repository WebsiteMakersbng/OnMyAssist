import { t, useLocale } from '../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { demoFormForRole } from '../auth/demoAccounts.js';
import RegisterForm from './RegisterForm.jsx';

function firstError(details) {
  return details ? Object.values(details)[0] : '';
}

// Customer sign-in shown over the booking page. In entry mode it gates the whole
// booking form and closing it leaves for Services; otherwise it appears before a
// request is sent and closing it keeps the filled form.
export default function LoginDialog({ serviceName, onSignedIn, onClose, mode = 'send' }) {
  useLocale();
  const ref = useRef(null);
  const { user, signIn } = useAuth();
  const [view, setView] = useState('signIn');
  const [form, setForm] = useState(() => demoFormForRole('customer'));
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [resetForm, setResetForm] = useState({ token: '', newPassword: '', confirm: '' });
  const [notice, setNotice] = useState('');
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
    const selectors = {
      create: '#dialog-name',
      forgot: '#dialog-forgot-identifier',
      reset: '#dialog-reset-token',
      signIn: '#dialog-identifier'
    };
    ref.current.querySelector(selectors[view] || '#dialog-identifier')?.focus();
  }, [view]);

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

  // Registration result applies only while this dialog is still open and the
  // session captured at submit time has not been replaced by another tab.
  function handleRegistered(result, ownerAtStart) {
    if (closed.current) return;
    if ((account.current?.id ?? null) !== ownerAtStart) return;
    applySession(result);
  }

  // AUD-032: register answers alike for new and taken identifiers, with no
  // session. Send the visitor to sign in with the generic message.
  function handleAccepted(result, ownerAtStart) {
    if (closed.current) return;
    if ((account.current?.id ?? null) !== ownerAtStart) return;
    setView('signIn');
    setError('');
    setNotice(result?.message || t('loginDialog.accountCreatedNotice'));
  }

  async function handleForgot(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    setNotice('');
    try {
      const result = await api('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: forgotIdentifier })
      });
      setNotice(result?.message || t('loginDialog.resetSentNotice'));
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setPending(false);
    }
  }

  async function handleReset(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    setNotice('');
    if (resetForm.newPassword !== resetForm.confirm) {
      setError(t('loginDialog.passwordsDoNotMatch'));
      setPending(false);
      return;
    }
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetForm.token, newPassword: resetForm.newPassword })
      });
      setResetForm({ token: '', newPassword: '', confirm: '' });
      setView('signIn');
      setNotice(t('loginDialog.passwordUpdated'));
    } catch (submitError) {
      setError(submitError.details ? Object.values(submitError.details)[0] : submitError.message);
    } finally {
      setPending(false);
    }
  }

  function close() {
    closed.current = true;
    onClose();
  }

  function switchView(next) {
    setView(next);
    setError('');
    setNotice('');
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
      <button type="button" className="dialog__close" onClick={close} aria-label={entry ? t('loginDialog.closeGoServices') : t('common.close')}>
        ✕
      </button>
      <h2 id="login-dialog-title">
        {creating
          ? t('login.signUp')
          : view === 'forgot' ? t('loginDialog.forgotPasswordTitle')
            : view === 'reset' ? t('login.resetPassword')
              : mode === 'favourites' ? t('booking.signInForFavouriteDrivers')
                : entry ? t('loginDialog.signInToBook') : t('loginDialog.signInToSend')}
      </h2>
      <p className="muted">
        {creating
          ? t('loginDialog.createAccountText')
          : view === 'forgot'
            ? t('loginDialog.forgotText')
            : view === 'reset'
              ? t('loginDialog.resetText')
              : entry
                ? t('loginDialog.savedText')
                : `${t('loginDialog.yourWord')} ${serviceName} ${t('loginDialog.detailsSavedSuffix')}`}
      </p>
      {!creating && user && user.role !== 'customer' && (
        <p className="dialog__note">
          You are signed in as {user.role}. Bookings need a customer account.
        </p>
      )}
      {notice && (
        <p className="alert" role="status">
          {notice}
        </p>
      )}

      {view === 'signIn' && (
        <form onSubmit={handleSignIn}>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="field" {...fieldProps('identifier')}>
            <label htmlFor="dialog-identifier">{t('login.mobileEmailUsername')}</label>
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
            <label htmlFor="dialog-password">{t('login.password')}</label>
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
            {pending ? t('login.signingIn') : entry ? t('common.signIn') : t('loginDialog.signInAndSend')}
          </button>
          {entry && (
            <button type="button" className="text-link dialog__switch" onClick={() => switchView('create')} disabled={pending}>
              {t('login.signUp')}
            </button>
          )}
          <button type="button" className="text-link dialog__switch" onClick={() => switchView('forgot')} disabled={pending}>
            {t('login.forgotPassword')}
          </button>
        </form>
      )}

      {view === 'forgot' && (
        <form onSubmit={handleForgot}>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="field">
            <label htmlFor="dialog-forgot-identifier">{t('login.mobileEmailUsername')}</label>
            <input
              id="dialog-forgot-identifier"
              autoComplete="username"
              value={forgotIdentifier}
              onChange={(event) => setForgotIdentifier(event.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn--block btn--large" disabled={pending}>
            {pending ? t('booking.sending') : t('login.sendResetCode')}
          </button>
          <button type="button" className="text-link dialog__switch" onClick={() => switchView('reset')} disabled={pending}>
            {t('login.enterResetCode')}
          </button>
          <button type="button" className="text-link dialog__switch" onClick={() => switchView('signIn')} disabled={pending}>
            {t('login.backToSignIn')}
          </button>
        </form>
      )}

      {view === 'reset' && (
        <form onSubmit={handleReset}>
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="field">
            <label htmlFor="dialog-reset-token">{t('login.resetCode')}</label>
            <input
              id="dialog-reset-token"
              autoComplete="one-time-code"
              value={resetForm.token}
              onChange={(event) => setResetForm((current) => ({ ...current, token: event.target.value }))}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="dialog-reset-new-password">{t('login.newPassword')}</label>
            <input
              id="dialog-reset-new-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={64}
              value={resetForm.newPassword}
              onChange={(event) => setResetForm((current) => ({ ...current, newPassword: event.target.value }))}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="dialog-reset-confirm">{t('login.confirmPassword')}</label>
            <input
              id="dialog-reset-confirm"
              type="password"
              autoComplete="new-password"
              value={resetForm.confirm}
              onChange={(event) => setResetForm((current) => ({ ...current, confirm: event.target.value }))}
              required
            />
          </div>
          <button type="submit" className="btn btn--block btn--large" disabled={pending}>
            {pending ? t('login.resetting') : t('login.resetPassword')}
          </button>
          <button type="button" className="text-link dialog__switch" onClick={() => switchView('signIn')} disabled={pending}>
            {t('login.backToSignIn')}
          </button>
        </form>
      )}

      {creating && (
        <RegisterForm
          idPrefix="dialog"
          currentOwnerId={user?.id ?? null}
          onRegistered={handleRegistered}
          onAccepted={handleAccepted}
          onBack={() => switchView('signIn')}
        />
      )}
    </dialog>
  );
}
