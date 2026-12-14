import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Briefcase, IdCard, Shield } from '../components/Icons.jsx';
import './login.css';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { demoFormForRole } from '../auth/demoAccounts.js';
import RegisterForm from '../components/RegisterForm.jsx';
import { t, useLocale } from '../i18n.js';

const ROLES = [
  { id: 'customer', label: 'Customer', icon: Briefcase },
  { id: 'employee', label: 'Driver', icon: IdCard },
  { id: 'admin', label: 'Admin', icon: Shield }
];

// Only same-origin relative paths may be honoured after sign-in (AUD-029).
// Protocol-relative (//host), backslash, and absolute URLs are rejected.
function safeReturnTo(value) {
  if (!value || typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (value.startsWith('/login')) return null;
  return value;
}

function firstError(details) {
  return details ? Object.values(details)[0] : '';
}

export default function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, signIn, sessionEnded } = useAuth();
  const requestedRole = searchParams.get('role');
  const role = ROLES.some((entry) => entry.id === requestedRole) ? requestedRole : 'customer';
  useLocale();
  const roleLabel = t(`role.${role}`);
  const [form, setForm] = useState(() => demoFormForRole(role));
  const [error, setError] = useState('');
  const [details, setDetails] = useState(null);
  const returnTo = safeReturnTo(searchParams.get('returnTo'));
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState('signIn');
  const [forgotIdType, setForgotIdType] = useState('mobile');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [resetForm, setResetForm] = useState(() => ({
    token: searchParams.get('token') || '',
    newPassword: '',
    confirm: ''
  }));
  const [pending, setPending] = useState(false);
  const [motionPaused, setMotionPaused] = useState(true);
  const videoRef = useRef(null);
  const tabRefs = useRef({});

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!preference.matches) video.play().catch(() => {});
    const pauseIfReduced = (event) => {
      if (event.matches) video.pause();
    };
    preference.addEventListener('change', pauseIfReduced);
    return () => preference.removeEventListener('change', pauseIfReduced);
  }, []);

  function toggleMotion() {
    const video = videoRef.current;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }

  if (user) {
    return <Navigate to={returnTo || `/dashboard/${user.role}`} replace />;
  }

  const selectRole = (next) => {
    setError('');
    setDetails(null);
    setNotice('');
    setMode('signIn');
    setForgotIdType('mobile');
    setForm(demoFormForRole(next));
    setSearchParams({ role: next });
  };

  const handleTabKeys = (event) => {
    const index = ROLES.findIndex((entry) => entry.id === role);
    let next = null;
    if (event.key === 'ArrowRight') next = ROLES[(index + 1) % ROLES.length];
    if (event.key === 'ArrowLeft') next = ROLES[(index + ROLES.length - 1) % ROLES.length];
    if (event.key === 'Home') next = ROLES[0];
    if (event.key === 'End') next = ROLES[ROLES.length - 1];
    if (!next) return;
    event.preventDefault();
    selectRole(next.id);
    tabRefs.current[next.id]?.focus();
  };

  const identifierKey = role === 'customer' || role === 'employee' ? 'identifier' : 'username';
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

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    clearFieldError(field === 'username' ? identifierKey : field);
  };

  function switchMode(next) {
    setMode(next);
    setError('');
    setDetails(null);
    setNotice('');
  }

  function finishSignIn(result) {
    signIn({ token: result.token, user: result.user });
    navigate(returnTo || `/dashboard/${result.user.role}`, { replace: true });
  }

  function focusFirstInvalid(failureDetails) {
    if (!failureDetails) return;
    const firstKey = Object.keys(failureDetails)[0];
    const targetId = firstKey === 'password' ? 'password' : 'username';
    window.requestAnimationFrame(() => document.getElementById(targetId)?.focus());
  }

  async function handleForgot(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    setNotice('');
    try {
      const payload = role === 'employee'
        ? { role: 'employee', identifier: forgotIdentifier, identifierType: forgotIdType }
        : { identifier: forgotIdentifier };
      const result = await api('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify(payload)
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
      setMode('signIn');
      setNotice(t('loginDialog.passwordUpdated'));
    } catch (submitError) {
      setError(submitError.details ? Object.values(submitError.details)[0] : submitError.message);
    } finally {
      setPending(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    setDetails(null);

    try {
      const payload = role === 'admin'
        ? { role, username: form.username, password: form.password }
        : { role, identifier: form.username, password: form.password };
      const result = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      finishSignIn(result);
    } catch (submitError) {
      setDetails(submitError.details || null);
      setError(firstError(submitError.details) || submitError.message);
      focusFirstInvalid(submitError.details);
      setPending(false);
    }
  }

  return (
    <div className="login-page">
      <div className="shell">
        <div className="login-card">
          <div className="login-card__form">
            <h1 className="visually-hidden">{t('login.pageTitle')}</h1>
            <div className="login-tabs" role="tablist" aria-label={t('login.signInAs')} onKeyDown={handleTabKeys}>
              {ROLES.map((entry) => (
                <button
                  key={entry.id}
                  ref={(node) => {
                    tabRefs.current[entry.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${entry.id}`}
                  aria-selected={entry.id === role}
                  aria-controls="login-panel"
                  tabIndex={entry.id === role ? 0 : -1}
                  className="login-tab"
                  onClick={() => selectRole(entry.id)}
                >
                  <entry.icon size={18} />
                  {t(`role.${entry.id}`)}
                </button>
              ))}
            </div>

            <div id="login-panel" role="tabpanel" aria-labelledby={`tab-${role}`}>
              {notice && (
                <p className="alert" role="status">
                  {notice}
                </p>
              )}
              {sessionEnded && mode === 'signIn' && (
                <p className="alert" role="status">
                  {t('login.sessionEnded')}
                </p>
              )}
              {mode === 'signIn' && (
              <form onSubmit={handleSubmit}>
                {error && (
                  <p className="alert" role="alert">
                    {error}
                  </p>
                )}

                <div className="field" {...fieldProps(identifierKey)}>
                  <label htmlFor="username">
                    {role === 'customer'
                      ? t('login.mobileEmailUsername')
                      : role === 'employee'
                        ? t('login.emailOrMobile')
                        : t('login.username')}
                  </label>
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={form.username}
                    onChange={update('username')}
                    aria-invalid={Boolean(fieldError(identifierKey))}
                    aria-describedby={fieldError(identifierKey) ? 'username-error' : undefined}
                    required
                  />
                  {fieldError(identifierKey) && (
                    <p className="field__error" id="username-error">{fieldError(identifierKey)}</p>
                  )}
                </div>

                <div className="field" {...fieldProps('password')}>
                  <label htmlFor="password">{t('login.password')}</label>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    value={form.password}
                    onChange={update('password')}
                    aria-invalid={Boolean(fieldError('password'))}
                    aria-describedby={fieldError('password') ? 'password-error' : undefined}
                    required
                  />
                  {fieldError('password') && (
                    <p className="field__error" id="password-error">{fieldError('password')}</p>
                  )}
                </div>

                <div className="login-card__submit">
                  <button type="submit" className="btn" disabled={pending}>
                    {pending ? t('login.signingIn') : `${t('login.signIn')} ${roleLabel}`}
                    <ArrowRight size={18} />
                  </button>
                </div>
                <div className="login-card__actions">
                  {role === 'customer' && (
                    <button type="button" className="text-link" onClick={() => switchMode('signUp')} disabled={pending}>
                      {t('login.signUp')}
                    </button>
                  )}
                  {role === 'employee' && (
                    <Link to="/apply" className="text-link login-card__apply-link">
                      {t('login.createAccount')}
                    </Link>
                  )}
                  <button type="button" className="text-link" onClick={() => switchMode('forgot')} disabled={pending}>
                    {t('login.forgotPassword')}
                  </button>
                </div>
              </form>
              )}

              {mode === 'signUp' && (
                <RegisterForm
                  idPrefix="login"
                  currentOwnerId={null}
                  onRegistered={(result) => finishSignIn(result)}
                  onAccepted={(result) => {
                    switchMode('signIn');
                    setNotice(result?.message || t('loginDialog.accountCreatedNotice'));
                  }}
                  onBack={() => switchMode('signIn')}
                />
              )}

              {mode === 'forgot' && (
                <form onSubmit={handleForgot}>
                  {error && (
                    <p className="alert" role="alert">
                      {error}
                    </p>
                  )}
                  {role === 'employee' && (
                    <div className="field">
                      <span id="forgot-id-type-label" className="login-id-type-label">{t('login.recoverWith')}</span>
                      <div className="login-id-types" role="group" aria-labelledby="forgot-id-type-label">
                        {[
                          { id: 'mobile', label: t('login.identifierMobile') },
                          { id: 'email', label: t('login.identifierEmail') },
                          { id: 'username', label: t('login.username') }
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`login-id-type${forgotIdType === opt.id ? ' is-active' : ''}`}
                            aria-pressed={forgotIdType === opt.id}
                            onClick={() => setForgotIdType(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="forgot-identifier">
                      {role === 'employee'
                        ? (forgotIdType === 'mobile'
                          ? t('login.identifierMobile')
                          : forgotIdType === 'email'
                            ? t('login.identifierEmail')
                            : t('login.username'))
                        : t('login.mobileEmailUsername')}
                    </label>
                    <input
                      id="forgot-identifier"
                      type={role === 'employee' && forgotIdType === 'email' ? 'email' : role === 'employee' && forgotIdType === 'mobile' ? 'tel' : 'text'}
                      autoComplete={role === 'employee' && forgotIdType === 'email' ? 'email' : role === 'employee' && forgotIdType === 'mobile' ? 'tel' : 'username'}
                      value={forgotIdentifier}
                      onChange={(event) => setForgotIdentifier(event.target.value)}
                      required
                    />
                  </div>
                  <div className="login-card__submit">
                    <button type="submit" className="btn" disabled={pending}>
                      {pending ? t('login.sending') : t('login.sendResetCode')}
                    </button>
                  </div>
                  <button type="button" className="text-link" onClick={() => switchMode('reset')} disabled={pending}>
                    {t('login.enterResetCode')}
                  </button>
                  <button type="button" className="text-link" onClick={() => switchMode('signIn')} disabled={pending}>
                    {t('login.backToSignIn')}
                  </button>
                </form>
              )}

              {mode === 'reset' && (
                <form onSubmit={handleReset}>
                  {error && (
                    <p className="alert" role="alert">
                      {error}
                    </p>
                  )}
                  <div className="field">
                    <label htmlFor="reset-token">{t('login.resetCode')}</label>
                    <input
                      id="reset-token"
                      type="text"
                      autoComplete="one-time-code"
                      value={resetForm.token}
                      onChange={(event) => setResetForm((current) => ({ ...current, token: event.target.value }))}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="reset-new-password">{t('login.newPassword')}</label>
                    <input
                      id="reset-new-password"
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
                    <label htmlFor="reset-confirm">{t('login.confirmPassword')}</label>
                    <input
                      id="reset-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={resetForm.confirm}
                      onChange={(event) => setResetForm((current) => ({ ...current, confirm: event.target.value }))}
                      required
                    />
                  </div>
                  <div className="login-card__submit">
                    <button type="submit" className="btn" disabled={pending}>
                      {pending ? t('login.resetting') : t('login.resetPassword')}
                    </button>
                  </div>
                  <button type="button" className="text-link" onClick={() => switchMode('signIn')} disabled={pending}>
                    {t('login.backToSignIn')}
                  </button>
                </form>
              )}
            </div>
          </div>

          <aside className="login-card__aside" aria-label={`${roleLabel} dashboard`}>
            <div className="login-card__motion">
              <video
                ref={videoRef}
                src="/images/login-drive.mp4"
                width="450"
                height="290"
                muted
                loop
                playsInline
                aria-hidden="true"
                onPlay={() => setMotionPaused(false)}
                onPause={() => setMotionPaused(true)}
              />
              <button type="button" className="login-card__motion-toggle" onClick={toggleMotion}>
                {motionPaused ? t('login.playAnimation') : t('login.pauseAnimation')}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
