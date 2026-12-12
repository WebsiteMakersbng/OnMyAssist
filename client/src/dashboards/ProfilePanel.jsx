import { t, useLocale } from '../i18n.js';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import './admin.css';

const ROLE_LABELS = { customer: t('job.customer'), employee: t('role.employee'), admin: t('profile.administrator') };

function firstError(error) {
  return error?.details ? Object.values(error.details)[0] : error?.message || t('profile.somethingWrong');
}

function ChangePasswordForm({ idPrefix, onChanged, showCurrent = true }) {
  useLocale();
  const { token, signIn } = useAuth();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [details, setDetails] = useState(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setError('');
    setDetails(null);
    if (form.newPassword !== form.confirm) {
      setDetails({ newPassword: t('loginDialog.passwordsDoNotMatch') });
      setError(t('loginDialog.passwordsDoNotMatch'));
      return;
    }
    setPending(true);
    try {
      const result = await api('/auth/change-password', {
        method: 'POST',
        ...(token ? { token } : {}),
        body: JSON.stringify({
          ...(showCurrent ? { currentPassword: form.currentPassword } : {}),
          newPassword: form.newPassword
        })
      });
      // The server issued a fresh session for the new password.
      signIn({ token: result.token, user: result.user });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      setDone(true);
      onChanged?.(result.user);
    } catch (submitError) {
      setError(firstError(submitError));
      setDetails(submitError.details || null);
    } finally {
      setPending(false);
    }
  }

  const fieldError = (field) => details?.[field];

  return (
    <form onSubmit={submit} noValidate className="profile-form">
      {error && <p className="alert" role="alert">{error}</p>}
      {done && <p className="alert profile-alert--ok" role="status">{t('profile.passwordChanged')}</p>}
      {showCurrent && (
        <div className="field" data-invalid={Boolean(fieldError('currentPassword'))}>
          <label htmlFor={`${idPrefix}-current`}>{t('profile.currentPassword')}</label>
          <input
            id={`${idPrefix}-current`}
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={update('currentPassword')}
            aria-invalid={Boolean(fieldError('currentPassword'))}
            aria-describedby={fieldError('currentPassword') ? `${idPrefix}-current-error` : undefined}
            required
          />
          {fieldError('currentPassword') && (
            <p className="field__error" id={`${idPrefix}-current-error`}>{fieldError('currentPassword')}</p>
          )}
        </div>
      )}
      <div className="field" data-invalid={Boolean(fieldError('newPassword'))}>
        <label htmlFor={`${idPrefix}-new`}>{t('login.newPassword')}</label>
        <input
          id={`${idPrefix}-new`}
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={64}
          value={form.newPassword}
          onChange={update('newPassword')}
          aria-invalid={Boolean(fieldError('newPassword'))}
          aria-describedby={fieldError('newPassword') ? `${idPrefix}-new-error` : `${idPrefix}-new-hint`}
          required
        />
        {fieldError('newPassword') ? (
          <p className="field__error" id={`${idPrefix}-new-error`}>{fieldError('newPassword')}</p>
        ) : (
          <p className="hint" id={`${idPrefix}-new-hint`}>{t('profile.passwordLengthHint')}</p>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-confirm`}>{t('login.confirmPassword')}</label>
        <input
          id={`${idPrefix}-confirm`}
          type="password"
          autoComplete="new-password"
          value={form.confirm}
          onChange={update('confirm')}
          required
        />
      </div>
      <button type="submit" className="btn" disabled={pending}>
        {pending ? t('profile.changing') : t('profile.changePassword')}
      </button>
    </form>
  );
}

// Shown before any dashboard use while the account carries
// must_change_password (seeded demo accounts, generated admin, and
// admin-created employees). Changing the password clears the flag (AUD-001).
export function ForcedPasswordChange({ user, onDone }) {
  useLocale();
  return (
    <section className="dash-section profile-forced" aria-labelledby="forced-password-title">
      <div className="admin-panel profile-panel">
        <div className="admin-panel__head">
          <h2 id="forced-password-title">{t('profile.changeToContinue')}</h2>
          <p>
            {user?.displayName ? `${user.displayName}, ${t('profile.yourWord')}` : t('profile.yourCapWord')} {t('profile.forcedTextTail')}
          </p>
        </div>
        <ChangePasswordForm idPrefix="forced" onChanged={onDone} />
      </div>
    </section>
  );
}

const NOTIFY_TYPE_OPTIONS = [
  ['booking_created', t('profile.notifBookingReceived')],
  ['offer_sent', t('profile.notifNewOffers')],
  ['offer_accepted', t('profile.notifDriverAssigned')],
  ['job_started', t('profile.notifTripStarted')],
  ['job_completed', t('profile.notifTripCompleted')],
  ['booking_cancelled', t('profile.notifBookingCancelled')],
  ['payment_pending', t('profile.notifPaymentDue')],
  ['payment_deadline_reminder', t('profile.notifPaymentReminders')],
  ['refund_due', t('profile.notifRefundDue')],
  ['refund_issued', t('profile.notifRefundIssued')]
];
const NOTIFY_CHANNEL_OPTIONS = [
  ['email', t('contact.email')],
  ['sms', t('profile.smsChannel')],
  ['whatsapp', t('common.whatsappOffice')]
];

// Per-type / per-channel outbox preferences (AUD-004). Security codes
// (password reset, phone OTP) always send and have no toggle here.
function NotificationPrefs({ user }) {
  useLocale();
  const { token } = useAuth();
  const resolved = user?.notifyPrefs || { types: {}, channels: {} };
  const [prefs, setPrefs] = useState(() => ({
    types: { ...resolved.types },
    channels: { ...resolved.channels }
  }));
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function toggle(group, key, value) {
    const next = {
      types: { ...prefs.types },
      channels: { ...prefs.channels },
      [group]: { ...prefs[group], [key]: value }
    };
    setPrefs(next);
    setStatus('');
    setError('');
    try {
      const result = await api('/auth/me/notifications', {
        method: 'PATCH',
        ...(token ? { token } : {}),
        body: JSON.stringify({ prefs: next })
      });
      if (result.prefs) {
        setPrefs({ types: { ...result.prefs.types }, channels: { ...result.prefs.channels } });
      }
      setStatus(t('profile.notifSaved'));
    } catch (saveError) {
      setError(firstError(saveError));
    }
  }

  const checkbox = (group, key, label) => (
    <div className="field" key={`${group}-${key}`}>
      <label>
        <input
          type="checkbox"
          checked={prefs[group]?.[key] !== false}
          onChange={(event) => toggle(group, key, event.target.checked)}
        />{' '}
        {label}
      </label>
    </div>
  );

  return (
    <>
      <h3 className="profile-subhead">{t('profile.notifications')}</h3>
      <p className="hint">
        {t('profile.notificationsText')}
      </p>
      {error && <p className="alert" role="alert">{error}</p>}
      {status && <p className="alert profile-alert--ok" role="status">{status}</p>}
      {NOTIFY_TYPE_OPTIONS.map(([key, label]) => checkbox('types', key, label))}
      {NOTIFY_CHANNEL_OPTIONS.map(([key, label]) => checkbox('channels', key, label))}
    </>
  );
}

export default function ProfilePanel({ user }) {
  useLocale();
  const { token, signOut, refreshAccount } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    displayName: user?.displayName || '',
    phone: user?.phone || '',
    email: user?.email || '',
    licenceNumber: user?.licenceNumber || ''
  });
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closePassword, setClosePassword] = useState('');
  const [closeError, setCloseError] = useState('');
  const [closing, setClosing] = useState(false);

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setSaved(false);
  };

  async function saveProfile(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    setDetails(null);
    setSaved(false);
    try {
      await api('/auth/me', {
        method: 'PATCH',
        ...(token ? { token } : {}),
        body: JSON.stringify({
          displayName: form.displayName,
          phone: form.phone,
          email: form.email,
          ...(user?.role === 'employee' ? { licenceNumber: form.licenceNumber } : {})
        })
      });
      await refreshAccount();
      setSaved(true);
    } catch (submitError) {
      setError(firstError(submitError));
      setDetails(submitError.details || null);
    } finally {
      setPending(false);
    }
  }

  async function closeAccount(event) {
    event.preventDefault();
    setClosing(true);
    setCloseError('');
    try {
      await api('/auth/close-account', {
        method: 'POST',
        ...(token ? { token } : {}),
        body: JSON.stringify({ password: closePassword })
      });
      signOut();
      navigate('/login', { replace: true });
    } catch (submitError) {
      setCloseError(firstError(submitError));
      setClosing(false);
    }
  }

  const fieldError = (field) => details?.[field];

  return (
    <section className="dash-section profile-section" aria-label={t('profile.yourProfile')}>
      <div className="admin-panel profile-panel">
        <div className="admin-panel__head">
          <h2>{t('profile.yourProfile')}</h2>
          <p>{t('profile.accountText')}</p>
        </div>

        <dl className="profile-details">
          <div><dt>{t('profile.nameLabel')}</dt><dd>{user?.displayName}</dd></div>
          <div><dt>{t('login.username')}</dt><dd>{user?.username}</dd></div>
          <div><dt>{t('profile.roleLabel')}</dt><dd>{ROLE_LABELS[user?.role] || user?.role}</dd></div>
          <div><dt>{t('contact.phone')}</dt><dd>{user?.phone || t('profile.notSet')}</dd></div>
          <div><dt>{t('contact.email')}</dt><dd>{user?.email || t('profile.notSet')}</dd></div>
          {user?.role === 'employee' && (
            <>
              <div>
                <dt>{t('profile.verificationLabel')}</dt>
                <dd>
                  <span className={`badge badge--${user?.verificationStatus === 'verified' ? 'confirmed' : user?.verificationStatus === 'rejected' ? t('charts.cancelledLower') : 'new'}`}>
                    {user?.verificationStatus === 'verified' ? t('empOverview.verified') : user?.verificationStatus === 'rejected' ? t('profile.rejected') : t('empOverview.pendingWord')}
                  </span>
                </dd>
              </div>
            </>
          )}
        </dl>

        <h3 className="profile-subhead">{t('profile.editProfile')}</h3>
        <form onSubmit={saveProfile} noValidate className="profile-form">
          {error && <p className="alert" role="alert">{error}</p>}
          {saved && <p className="alert profile-alert--ok" role="status">{t('profile.saved')}</p>}
          <div className="field" data-invalid={Boolean(fieldError('displayName'))}>
            <label htmlFor="profile-name">{t('register.fullName')}</label>
            <input
              id="profile-name"
              autoComplete="name"
              maxLength={120}
              value={form.displayName}
              onChange={update('displayName')}
              aria-invalid={Boolean(fieldError('displayName'))}
              aria-describedby={fieldError('displayName') ? 'profile-name-error' : undefined}
              required
            />
            {fieldError('displayName') && <p className="field__error" id="profile-name-error">{fieldError('displayName')}</p>}
          </div>
          <div className="field" data-invalid={Boolean(fieldError('phone'))}>
            <label htmlFor="profile-phone">{t('contact.phone')}</label>
            <input
              id="profile-phone"
              type="tel"
              autoComplete="tel"
              maxLength={20}
              value={form.phone}
              onChange={update('phone')}
              aria-invalid={Boolean(fieldError('phone'))}
              aria-describedby={fieldError('phone') ? 'profile-phone-error' : 'profile-phone-hint'}
            />
            {fieldError('phone') ? (
              <p className="field__error" id="profile-phone-error">{fieldError('phone')}</p>
            ) : (
              <p className="hint" id="profile-phone-hint">{t('profile.mobileHint')}</p>
            )}
          </div>
          <div className="field" data-invalid={Boolean(fieldError('email'))}>
            <label htmlFor="profile-email">{t('contact.email')}</label>
            <input
              id="profile-email"
              type="email"
              autoComplete="email"
              maxLength={190}
              value={form.email}
              onChange={update('email')}
              aria-invalid={Boolean(fieldError('email'))}
              aria-describedby={fieldError('email') ? 'profile-email-error' : undefined}
            />
            {fieldError('email') && <p className="field__error" id="profile-email-error">{fieldError('email')}</p>}
          </div>
          {user?.role === 'employee' && (
            <div className="field" data-invalid={Boolean(fieldError('licenceNumber'))}>
              <label htmlFor="profile-licence">{t('profile.licenceNumber')}</label>
              <input
                id="profile-licence"
                autoComplete="off"
                maxLength={64}
                value={form.licenceNumber}
                onChange={update('licenceNumber')}
                aria-invalid={Boolean(fieldError('licenceNumber'))}
                aria-describedby={fieldError('licenceNumber') ? 'profile-licence-error' : 'profile-licence-hint'}
              />
              {fieldError('licenceNumber') ? (
                <p className="field__error" id="profile-licence-error">{fieldError('licenceNumber')}</p>
              ) : (
                <p className="hint" id="profile-licence-hint">{t('profile.verificationCheckedText')}</p>
              )}
            </div>
          )}
          <button type="submit" className="btn" disabled={pending}>
            {pending ? t('profile.saving') : t('profile.saveProfile')}
          </button>
        </form>

        <h3 className="profile-subhead">{t('profile.changePassword')}</h3>
        <ChangePasswordForm idPrefix="profile" />

        <NotificationPrefs user={user} />

        <h3 className="profile-subhead">{t('profile.closeAccount')}</h3>
        <p className="hint">
          {t('profile.closeAccountText')}
        </p>
        {!closeOpen ? (
          <button type="button" className="btn btn--ghost profile-close-btn" onClick={() => setCloseOpen(true)}>
            {t('profile.closeMyAccount')}
          </button>
        ) : (
          <form onSubmit={closeAccount} noValidate className="profile-form profile-close-form">
            {closeError && <p className="alert" role="alert">{closeError}</p>}
            <div className="field">
              <label htmlFor="profile-close-password">{t('profile.enterPasswordConfirm')}</label>
              <input
                id="profile-close-password"
                type="password"
                autoComplete="current-password"
                value={closePassword}
                onChange={(event) => setClosePassword(event.target.value)}
                required
              />
            </div>
            <div className="profile-close-actions">
              <button type="submit" className="btn profile-danger-btn" disabled={closing}>
                {closing ? t('profile.closing') : t('profile.confirmClose')}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={closing}
                onClick={() => { setCloseOpen(false); setClosePassword(''); setCloseError(''); }}
              >
                {t('profile.keepMyAccount')}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
