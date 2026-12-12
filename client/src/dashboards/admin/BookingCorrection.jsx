import { localeBcp47, t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import LoadingState from '../../components/LoadingState.jsx';

// Admin booking correction (AUD-040): safe-field edits re-validated by the
// server through checkBooking, plus the internal notes thread. The dialog
// sends only fields the admin actually changed; server-side validation
// errors (error.details) are mapped back onto the matching input.

function answersObject(request) {
  const object = {};
  for (const answer of request.answers || []) object[answer.key] = answer.value;
  return object;
}

function noteOf(request) {
  const answers = request.answers || [];
  const note = answers.find((answer) => answer.key === 'customer_note')
    || answers.find((answer) => /note|instruction/.test(answer.key || ''));
  return note?.value ?? '';
}

// Stored scheduleAt is a UTC instant; the datetime-local input works in
// Hyderabad wall time (UTC+05:30), the same terms the trip form collects.
function scheduleInputValue(request) {
  const { trip } = request.driverBookingSnapshot ?? {};
  if (trip?.scheduleAt) {
    const shifted = new Date(Date.parse(trip.scheduleAt) + 19_800_000);
    return shifted.toISOString().slice(0, 16);
  }
  const answers = answersObject(request);
  return answers.service_date ? `${answers.service_date}T${answers.start_time || '09:00'}` : '';
}

const ERROR_KEYS = {
  schedule: ['scheduleDate', 'scheduleTime', 'scheduleAt', 'service_date', 'start_time',
    'driverBooking.trip.schedule.date', 'driverBooking.trip.schedule.time'],
  pickupAddress: ['pickupAddress', 'pickup_address', 'driverBooking.trip.pickupAddress'],
  destination: ['destination', 'driverBooking.trip.destination'],
  riderName: ['riderName', 'rider.name', 'driverBooking.trip.riderContact.name'],
  riderPhone: ['riderPhone', 'rider.phone', 'driverBooking.trip.riderContact.phone', 'contact_phone'],
  riderCity: ['riderCity', 'rider.city', 'driverBooking.trip.riderContact.city'],
  quantity: ['quantity', 'durationMinutes', 'bookingQuantity'],
  customerNote: ['customerNote', 'customer_note']
};

function detailFor(details, field) {
  if (!details) return '';
  for (const key of ERROR_KEYS[field] || []) {
    if (details[key]) return details[key];
  }
  return '';
}

export function EditBookingDialog({ request, token, onClose, onSaved }) {
  useLocale();
  const dialogRef = useRef(null);
  const trip = request.driverBookingSnapshot?.trip ?? {};
  const answers = answersObject(request);
  const initial = {
    schedule: scheduleInputValue(request),
    pickupAddress: trip.pickupAddress ?? answers.pickup_address ?? '',
    destination: trip.destination ?? answers.destination ?? '',
    riderName: trip.riderContact?.name ?? '',
    riderPhone: trip.riderContact?.phone ?? '',
    riderCity: trip.riderContact?.city ?? '',
    quantity: request.quote?.quantity ?? (request.durationMinutes ? String(Math.round(request.durationMinutes / 60)) : ''),
    customerNote: noteOf(request)
  };
  const [schedule, setSchedule] = useState(initial.schedule);
  const [pickupAddress, setPickupAddress] = useState(initial.pickupAddress);
  const [destination, setDestination] = useState(initial.destination);
  const [riderName, setRiderName] = useState(initial.riderName);
  const [riderPhone, setRiderPhone] = useState(initial.riderPhone);
  const [riderCity, setRiderCity] = useState(initial.riderCity);
  const [quantity, setQuantity] = useState(String(initial.quantity));
  const [customerNote, setCustomerNote] = useState(initial.customerNote);
  const [error, setError] = useState('');
  const [details, setDetails] = useState(null);
  const [busy, setBusy] = useState(false);

  const paid = request.paymentStatus === 'paid';
  const riderTouched = riderName !== initial.riderName || riderPhone !== initial.riderPhone;
  const showRiderCity = !initial.riderCity && riderTouched;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  async function save(event) {
    event.preventDefault();
    const payload = {};
    if (schedule && schedule !== initial.schedule) {
      const [date, time] = schedule.split('T');
      payload.scheduleDate = date;
      payload.scheduleTime = time || '09:00';
    }
    if (pickupAddress !== initial.pickupAddress) payload.pickupAddress = pickupAddress;
    if (destination !== initial.destination) payload.destination = destination;
    if (riderName !== initial.riderName) payload.riderName = riderName;
    if (riderPhone !== initial.riderPhone) payload.riderPhone = riderPhone;
    if (showRiderCity && riderCity !== initial.riderCity) payload.riderCity = riderCity;
    if (quantity !== '' && Number(quantity) !== Number(initial.quantity)) payload.quantity = Number(quantity);
    if (customerNote !== initial.customerNote) payload.customerNote = customerNote;
    if (!Object.keys(payload).length) {
      setError(t('correction.changeAtLeastOne'));
      setDetails(null);
      return;
    }
    setBusy(true);
    setError('');
    setDetails(null);
    try {
      const data = await api(`/admin/requests/${request.id}/fields`, {
        method: 'PATCH', token, body: JSON.stringify(payload)
      });
      onSaved(data.request);
    } catch (failure) {
      setError(failure.message);
      setDetails(failure.details || null);
      setBusy(false);
    }
  }

  const fieldError = (field) => detailFor(details, field);

  return (
    <dialog ref={dialogRef} className="modal" aria-labelledby="edit-booking-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="modal__head">
        <div>
          <h3 id="edit-booking-title">Edit booking · {request.reference}</h3>
          <p className="muted">{request.serviceName} · {request.customer?.displayName}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('correction.closeDialog')} disabled={busy}>✕</button>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="edit-schedule">{t('correction.pickupDateTime')}</label>
          <input id="edit-schedule" type="datetime-local" value={schedule} disabled={busy}
            onChange={(event) => setSchedule(event.target.value)} />
          {fieldError('schedule') && <p className="field-error" role="alert">{fieldError('schedule')}</p>}
        </div>
        <div className="field">
          <label htmlFor="edit-pickup-address">{t('review.pickupAddress')}</label>
          <textarea id="edit-pickup-address" value={pickupAddress} disabled={busy} maxLength={500} rows={2}
            onChange={(event) => setPickupAddress(event.target.value)} />
          {fieldError('pickupAddress') && <p className="field-error" role="alert">{fieldError('pickupAddress')}</p>}
        </div>
        <div className="field">
          <label htmlFor="edit-destination">{t('review.destination')}</label>
          <textarea id="edit-destination" value={destination} disabled={busy} maxLength={500} rows={2}
            onChange={(event) => setDestination(event.target.value)} />
          {fieldError('destination') && <p className="field-error" role="alert">{fieldError('destination')}</p>}
        </div>
        <div className="field">
          <label htmlFor="edit-rider-name">{t('correction.riderName')}</label>
          <input id="edit-rider-name" type="text" value={riderName} disabled={busy} maxLength={120}
            onChange={(event) => setRiderName(event.target.value)} />
          {fieldError('riderName') && <p className="field-error" role="alert">{fieldError('riderName')}</p>}
        </div>
        <div className="field">
          <label htmlFor="edit-rider-phone">{t('review.riderPhone')}</label>
          <input id="edit-rider-phone" type="tel" value={riderPhone} disabled={busy} maxLength={20}
            onChange={(event) => setRiderPhone(event.target.value)} />
          {fieldError('riderPhone') && <p className="field-error" role="alert">{fieldError('riderPhone')}</p>}
        </div>
        {showRiderCity && (
          <div className="field">
            <label htmlFor="edit-rider-city">{t('review.riderCity')}</label>
            <input id="edit-rider-city" type="text" value={riderCity} disabled={busy} maxLength={120}
              onChange={(event) => setRiderCity(event.target.value)} />
            <p className="hint">{t('correction.riderChangeHint')}</p>
            {fieldError('riderCity') && <p className="field-error" role="alert">{fieldError('riderCity')}</p>}
          </div>
        )}
        <div className="field">
          <label htmlFor="edit-quantity">{t('correction.durationHours')}</label>
          <input id="edit-quantity" type="number" min="1" step="1" value={quantity} disabled={busy || paid}
            onChange={(event) => setQuantity(event.target.value)} />
          {paid && <p className="hint">{t('correction.paidDurationLocked')}</p>}
          {fieldError('quantity') && <p className="field-error" role="alert">{fieldError('quantity')}</p>}
        </div>
        <div className="field">
          <label htmlFor="edit-customer-note">{t('card.customerNote')}</label>
          <textarea id="edit-customer-note" value={customerNote} disabled={busy} maxLength={2000} rows={3}
            onChange={(event) => setCustomerNote(event.target.value)} />
          {fieldError('customerNote') && <p className="field-error" role="alert">{fieldError('customerNote')}</p>}
        </div>
        <div className="request__actions">
          <button type="submit" className="btn btn--small" disabled={busy}>
            {busy ? t('profile.saving') : t('common.saveChanges')}
          </button>
          <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={onClose}>{t('job.goBack')}</button>
        </div>
      </form>
    </dialog>
  );
}

// Internal notes thread for the expanded booking row (AUD-040). Loads on
// first open; a 503 from an unmigrated database surfaces as the inline error.
export function RequestNotesThread({ request, token }) {
  useLocale();
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api(`/admin/requests/${request.id}/notes`, { token })
      .then((data) => { if (active) setNotes(data.notes || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [request.id, token]);

  async function addNote(event) {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    setError('');
    try {
      const data = await api(`/admin/requests/${request.id}/notes`, {
        method: 'POST', token, body: JSON.stringify({ body: text })
      });
      setNotes((current) => [...(current || []), data.note]);
      setBody('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="request-notes">
      <h4>{t('correction.internalNotes')}</h4>
      {error && <p className="alert" role="alert">{error}</p>}
      {notes === null && !error && <LoadingState label={t('correction.loadingNotes')} rows={1} />}
      {notes !== null && notes.length === 0 && <p className="muted">{t('correction.noNotesYet')}</p>}
      {notes !== null && notes.length > 0 && (
        <ul className="request-notes__list" aria-label={t('correction.notesThread')}>
          {notes.map((note) => (
            <li key={note.id}>
              <strong>{note.authorName || t('correction.staffWord')}</strong>
              <span className="muted"> · {new Date(note.createdAt).toLocaleString(localeBcp47(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
              <p>{note.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={addNote}>
        <div className="field">
          <label htmlFor={`note-${request.id}`}>{t('correction.addNote')}</label>
          <textarea id={`note-${request.id}`} value={body} disabled={busy} maxLength={2000} rows={2}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t('correction.staffOnlyPlaceholder')} />
        </div>
        <button type="submit" className="btn btn--ghost btn--small" disabled={busy || !body.trim()}>
          {busy ? t('correction.addingNote') : t('correction.addNoteButton')}
        </button>
      </form>
    </div>
  );
}
