import { t, useLocale } from '../i18n.js';
import { useState } from 'react';
import { api } from '../api.js';
import { customerCreateErrors } from '../../../shared/account.mjs';

const EMPTY_CREATE = { name: '', mobile: '', email: '', password: '' };

function firstError(details) {
  return details ? Object.values(details)[0] : '';
}

// Customer registration form shared by the booking LoginDialog and the /login
// page (AUD-008). Validation rules come from shared/account.mjs so the popup
// and the full page never drift. On success the server result is handed to
// onRegistered together with the account id captured when the submit began,
// so the dialog can refuse a result that lands on a changed session.
export default function RegisterForm({ idPrefix = 'register', currentOwnerId = null, onRegistered, onAccepted, onBack }) {
  useLocale();
  const [create, setCreate] = useState(EMPTY_CREATE);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [details, setDetails] = useState(null);
  const [pending, setPending] = useState(false);

  const fieldError = (field) => details?.[field];
  const fieldProps = (field) => ({
    'data-invalid': fieldError(field) ? 'true' : 'false'
  });

  function clearFieldError(key) {
    setDetails((current) => {
      if (!current?.[key]) return current;
      const next = { ...current };
      delete next[key];
      return Object.keys(next).length ? next : null;
    });
  }

  const updateCreate = (field) => (event) => {
    setCreate((current) => ({ ...current, [field]: event.target.value }));
    clearFieldError(field);
  };

  function showFailure(submitError) {
    setError(submitError.details ? firstError(submitError.details) : submitError.message);
    setDetails(submitError.details || null);
    setPending(false);
  }

  async function handleCreate(event) {
    event.preventDefault();
    const { details: fieldErrors } = customerCreateErrors(create);
    if (Object.keys(fieldErrors).length) {
      setError(firstError(fieldErrors));
      setDetails(fieldErrors);
      return;
    }
    const ownerAtStart = currentOwnerId ?? null;
    setPending(true);
    setError('');
    setNotice('');
    setDetails(null);
    try {
      const result = await api('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ ...create })
      });
      // AUD-032: the server answers created and already-taken identifiers
      // alike, with no session. Only a token result signs in directly.
      if (result?.token) {
        onRegistered(result, ownerAtStart);
        return;
      }
      if (onAccepted) {
        onAccepted(result, ownerAtStart);
        return;
      }
      setNotice(result?.message || t('loginDialog.accountCreatedNotice'));
      setPending(false);
    } catch (submitError) {
      showFailure(submitError);
    }
  }

  const id = (suffix) => `${idPrefix}-${suffix}`;

  return (
    <form onSubmit={handleCreate}>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert" role="status">
          {notice}
        </p>
      )}
      <div className="field" {...fieldProps('name')}>
        <label htmlFor={id('name')}>{t('register.fullName')}</label>
        <input
          id={id('name')}
          autoComplete="name"
          maxLength={120}
          value={create.name}
          onChange={updateCreate('name')}
          aria-invalid={Boolean(fieldError('name'))}
          aria-describedby={fieldError('name') ? id('name-error') : undefined}
          required
        />
        {fieldError('name') && <p className="field__error" id={id('name-error')}>{fieldError('name')}</p>}
      </div>
      <div className="field" {...fieldProps('mobile')}>
        <label htmlFor={id('mobile')}>{t('register.mobileNumber')}</label>
        <input
          id={id('mobile')}
          type="tel"
          autoComplete="tel"
          maxLength={20}
          value={create.mobile}
          onChange={updateCreate('mobile')}
          aria-invalid={Boolean(fieldError('mobile'))}
          aria-describedby={fieldError('mobile') ? id('mobile-error') : undefined}
          required
        />
        {fieldError('mobile') && (
          <p className="field__error" id={id('mobile-error')}>{fieldError('mobile')}</p>
        )}
      </div>
      <div className="field" {...fieldProps('email')}>
        <label htmlFor={id('email')}>{t('register.emailOptional')}</label>
        <input
          id={id('email')}
          type="email"
          autoComplete="email"
          maxLength={190}
          value={create.email}
          onChange={updateCreate('email')}
          aria-invalid={Boolean(fieldError('email'))}
          aria-describedby={fieldError('email') ? id('email-error') : undefined}
        />
        {fieldError('email') && <p className="field__error" id={id('email-error')}>{fieldError('email')}</p>}
      </div>
      <div className="field" {...fieldProps('password')}>
        <label htmlFor={id('new-password')}>{t('login.password')}</label>
        <input
          id={id('new-password')}
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={64}
          value={create.password}
          onChange={updateCreate('password')}
          aria-invalid={Boolean(fieldError('password'))}
          aria-describedby={fieldError('password') ? id('new-password-error') : id('new-password-hint')}
          required
        />
        {fieldError('password') ? (
          <p className="field__error" id={id('new-password-error')}>{fieldError('password')}</p>
        ) : (
          <p className="hint" id={id('new-password-hint')}>{t('register.passwordHint')}</p>
        )}
      </div>
      <button type="submit" className="btn btn--block btn--large" disabled={pending}>
        {pending ? t('register.signingUp') : t('login.signUp')}
      </button>
      {onBack && (
        <button type="button" className="text-link dialog__switch" onClick={onBack} disabled={pending}>
          {t('login.backToSignIn')}
        </button>
      )}
    </form>
  );
}
