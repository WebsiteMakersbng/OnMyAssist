import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext.jsx';
import LoginDialog from '../LoginDialog.jsx';
import { submitSavedBooking } from './checkoutDraft.js';

export default function BookingRecovery({ pending, onBooked, onRejected }) {
  useLocale();
  const { user, token, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [askLogin, setAskLogin] = useState(false);
  const running = useRef(false);
  const ownAccount = user?.role === 'customer' && user.id === pending.ownerId;

  async function resume(activeToken = token, activeUser = user) {
    if (running.current) return;
    if (activeUser?.role !== 'customer' || activeUser.id !== pending.ownerId) {
      setAskLogin(false);
      setMessage(t('booking.confirmSubmissionText'));
      return;
    }
    running.current = true;
    setBusy(true);
    setAskLogin(false);
    setMessage('');
    try {
      const result = await submitSavedBooking(pending, activeToken);
      onBooked(result.request, pending.ownerId);
    } catch (failure) {
      if (failure.bookingRejected) onRejected(failure);
      else if ([401, 403].includes(failure.status)) {
        signOut();
        setAskLogin(true);
        setMessage(failure.code === 'booking_account_changed'
          ? t('booking.confirmSubmissionText') : '');
      } else setMessage(failure.message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (ownAccount && token) resume();
  }, [ownAccount, token]);

  return (
    <section className="book__panel" aria-busy={busy}>
      <h2 className="book__heading">{t('booking.confirmSubmissionTitle')}</h2>
      <p role="status">{busy ? t('booking.checkingSavedSubmission') : t('booking.savedInTab')}</p>
      {message && <p className="alert" role="alert">{message}</p>}
      {!busy && <button type="button" className="btn" onClick={() => ownAccount ? resume() : setAskLogin(true)}>
        {ownAccount ? t('booking.checkSubmission') : t('booking.signInToCheck')}
      </button>}
      {ownAccount && <p className="book__note"><Link className="text-link" to="/dashboard/customer">{t('booking.myBookings')}</Link></p>}
      {askLogin && <LoginDialog serviceName={t('common.driverAssist')} onSignedIn={resume} onClose={() => setAskLogin(false)} />}
    </section>
  );
}
