import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext.jsx';
import LoginDialog from '../LoginDialog.jsx';
import { submitSavedBooking } from './checkoutDraft.js';

export default function BookingRecovery({ pending, onBooked, onRejected }) {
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
      setMessage('Sign in with the customer account that submitted this booking.');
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
          ? 'Sign in with the customer account that submitted this booking.' : '');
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
      <h2 className="book__heading">Confirm your booking submission</h2>
      <p role="status">{busy ? 'Checking your saved submission…' : 'Your trip and payment choice are saved in this tab.'}</p>
      {message && <p className="alert" role="alert">{message}</p>}
      {!busy && <button type="button" className="btn" onClick={() => ownAccount ? resume() : setAskLogin(true)}>
        {ownAccount ? 'Check submission' : 'Sign in to check submission'}
      </button>}
      {ownAccount && <p className="book__note"><Link className="text-link" to="/dashboard/customer">My bookings</Link></p>}
      {askLogin && <LoginDialog serviceName="Driver Assist" onSignedIn={resume} onClose={() => setAskLogin(false)} />}
    </section>
  );
}
