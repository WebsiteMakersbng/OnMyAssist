import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../../api.js';
import { Briefcase, Car, Check, Clock, Close, Flag, Help, Phone, Pin, User } from '../../components/Icons.jsx';
import { formatDistanceRate, formatTripDateTime } from '../../driverBooking.js';
import AnswerList from '../AnswerList.jsx';
import { OFFICE_PHONE_TEL } from '../employee/employeeUtils.js';
import PaymentStatus from '../PaymentStatus.jsx';
import TripSummary from '../TripSummary.jsx';
import { isFinished, STATUS_LABELS } from './customerUtils.js';

const RATING_TAGS = [
  ['punctual', t('card.punctual')],
  ['clean_driving', t('card.cleanDriving')],
  ['polite', t('card.polite')],
  ['phone_quiet', t('card.phoneQuiet')]
];
const ISSUE_CATEGORIES = [
  ['complaint', t('card.complaint')], ['no_show', t('card.driverNoShow')], ['late', t('card.lateArrival')],
  ['unsafe', t('card.feltUnsafe')], ['payment', t('card.paymentProblem')], ['other', t('card.somethingElse')]
];
const CANCELLABLE = ['new', 'assigned', 'accepted'];

function slugifyService(name) {
  return String(name || 'driver-assist').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function istSplit(iso) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return { date: '', time: '' };
  const shifted = new Date(Date.parse(iso) + 19_800_000);
  return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) };
}

function answerValue(request, key) {
  return (request.answers || []).find((answer) => answer.key === key)?.value ?? '';
}

function nextStepText(request) {
  const arrived = request.timeline?.find((step) => step.key === 'driver_arrived')?.at;
  switch (request.status) {
    case 'new': return t('card.findingDriverText');
    case 'assigned': return t('card.offeredText');
    case 'accepted': return arrived
      ? t('card.arrivedText')
      : t('card.confirmedText');
    case 'in_progress': return t('card.underwayText');
    case 'completed': return t('card.completedText');
    case 'cancelled': return t('card.cancelledText');
    default: return '';
  }
}

function waitingText(request) {
  if (!['new', 'assigned'].includes(request.status) || !request.createdAt) return '';
  const minutes = Math.floor((Date.now() - new Date(request.createdAt).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return '';
  return minutes < 1 ? t('card.waitingUnderMinute') : `${t('card.waitingWord')} ${minutes} ${t('card.minSoFar')}`;
}

const formatDate = (value) => new Intl.DateTimeFormat(localeBcp47(), {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata'
}).format(value);

function timeLeft(deadline) {
  const ms = new Date(deadline).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return t('card.deadlinePassed');
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days} ${days === 1 ? t('card.dayWord') : t('card.daysWord')} ${t('card.leftWord')}`;
  if (hours > 0) return `${hours} ${hours === 1 ? t('card.hourWord') : t('card.hoursWord')} ${t('card.leftWord')}`;
  return `${minutes} ${minutes === 1 ? t('card.minuteWord') : t('card.minutesWord')} ${t('card.leftWord')}`;
}

export default function CustomerBookingCard({ request, payment, token, onChanged }) {
  useLocale();
  const navigate = useNavigate();
  const finished = isFinished(request);
  const paymentState = payment.results[request.id];
  const showRefresh = !finished || ['online_pending', 'refund_due', 'refund_pending'].includes(request.paymentStatus);
  const [invoice, setInvoice] = useState(null);
  const [invoiceError, setInvoiceError] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const invoiceButtonRef = useRef(null);
  const amountDue = request.paymentMethod
    && ['offline_due', 'online_pending'].includes(request.paymentStatus);

  // Self-service actions (Batch 9): cancel/edit/extend/rate/report.
  const [dialog, setDialog] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionDone, setActionDone] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [extendHours, setExtendHours] = useState('1');
  const [stars, setStars] = useState(request.myRating?.stars ?? 0);
  const [ratingTags, setRatingTags] = useState(request.myRating?.tags ?? []);
  const [ratingNote, setRatingNote] = useState(request.myRating?.note ?? '');
  const [issueCategory, setIssueCategory] = useState('complaint');
  const [issueDetail, setIssueDetail] = useState('');
  const scheduled = istSplit(request.driverBookingSnapshot?.trip?.scheduleAt);
  const [editForm, setEditForm] = useState({
    pickupAddress: request.driverBookingSnapshot?.trip?.pickupAddress ?? answerValue(request, 'pickup_address'),
    destination: request.driverBookingSnapshot?.trip?.destination ?? answerValue(request, 'destination'),
    scheduleDate: scheduled.date,
    scheduleTime: scheduled.time,
    quantity: request.quote?.quantity ?? Math.round((request.durationMinutes || 0) / 60),
    customerNote: answerValue(request, 'customer_note')
  });

  const helpUrl = `/contact?booking=${encodeURIComponent(request.reference)}&service=${slugifyService(request.serviceName)}`;
  const refundCopy = request.paymentMethod === 'online' && request.paymentStatus === 'paid'
    ? `You paid ${formatRate(request.priceAmount)} online. Cancelling puts it into refund-due and our office will process the refund.`
    : request.paymentMethod
      ? t('card.noRefundNotCollected')
      : t('card.noRefundNotOnline');

  async function runAction(action, successMessage) {
    setActionBusy(true);
    setActionError('');
    try {
      await action();
      setActionDone(successMessage);
      setDialog(null);
      onChanged?.();
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function doCancel() {
    await runAction(
      () => api(`/customer/requests/${request.id}/cancel`, {
        method: 'POST', token, body: JSON.stringify({ reason: cancelReason })
      }),
      t('card.bookingCancelled')
    );
  }

  async function doEdit() {
    await runAction(
      () => api(`/customer/requests/${request.id}/fields`, {
        method: 'PATCH', token, body: JSON.stringify(editForm)
      }),
      t('card.bookingUpdated')
    );
  }

  async function doExtend() {
    await runAction(
      () => api(`/customer/requests/${request.id}/extend`, {
        method: 'POST', token, body: JSON.stringify({ extraHours: Number(extendHours) })
      }),
      t('card.tripExtended')
    );
  }

  async function doRebook() {
    setActionBusy(true);
    setActionError('');
    try {
      const data = await api(`/customer/requests/${request.id}/rebook-snapshot`, { token });
      sessionStorage.setItem('oma.rebook', JSON.stringify(data.snapshot));
      navigate('/book');
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function doRate() {
    if (!stars) {
      setActionError(t('card.chooseRatingFirst'));
      return;
    }
    await runAction(
      () => api(`/customer/requests/${request.id}/rating`, {
        method: request.myRating ? 'PUT' : 'POST',
        token,
        body: JSON.stringify({ stars, tags: ratingTags, note: ratingNote })
      }),
      request.myRating ? t('card.ratingUpdated') : t('card.ratingThanks')
    );
  }

  async function doReportIssue() {
    await runAction(
      () => api(`/customer/requests/${request.id}/issues`, {
        method: 'POST', token, body: JSON.stringify({ category: issueCategory, detail: issueDetail })
      }),
      t('card.issueReported')
    );
  }

  async function openInvoice() {
    setInvoiceOpen(true);
    setInvoiceError('');
    try {
      const data = await api(`/customer/requests/${request.id}/invoice`, { token });
      setInvoice(data.invoice);
    } catch (failure) {
      setInvoiceError(failure.message);
    }
  }

  function closeInvoice() {
    setInvoiceOpen(false);
    invoiceButtonRef.current?.focus();
  }

  function printInvoice() {
    document.body.classList.add('invoice-printing');
    window.print();
    document.body.classList.remove('invoice-printing');
  }

  return (
    <li id={`booking-${request.id}`} className="customer-booking" tabIndex={-1}>
      <div className="customer-booking__head">
        <span className="admin-recent__icon"><Briefcase size={18} /></span>
        <div>
          <h3>{request.serviceName}</h3>
          <p>{request.reference} · {formatDate(new Date(request.createdAt))}</p>
        </div>
        <span className="admin-status" data-status={request.status}>
          {STATUS_LABELS[request.status] || request.status}
        </span>
      </div>

      <div className="customer-booking__facts">
        <span>{request.driverBookingSnapshot?.pricing && t('review.hourlySubtotalSpace')}{formatRate(request.priceAmount)}</span>
        <span><Clock size={15} /> {formatDuration(request.durationMinutes)}</span>
        {request.area
          ? <span><Pin size={15} /> {request.area.name}</span>
          : request.pickupAreaText
            ? <span><Pin size={15} /> {request.pickupAreaText}</span>
            : request.pickupPostalCode && <span><Pin size={15} /> {t('booking.pickupPostalCode')}: {request.pickupPostalCode}</span>}
      </div>

      <p className="hint customer-booking__next" role="status">
        {nextStepText(request)}{waitingText(request) ? ` ${waitingText(request)}` : ''}
      </p>

      {actionError && <p className="alert" role="alert">{actionError}</p>}
      {actionDone && <p className="hint" role="status">{actionDone}</p>}

      <div className="request__actions customer-booking__cta">
        <button type="button" className="btn btn--dark btn--small" onClick={() => setDetailOpen(true)}>
          {t('card.viewDetails')}
        </button>
      </div>

      {detailOpen && (
        <div className="invoice-overlay" role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) setDetailOpen(false); }}>
          <div className="invoice-sheet customer-booking__sheet" role="dialog" aria-modal="true"
            aria-label={`${request.serviceName} ${request.reference}`}>
            <div className="customer-booking__sheet-head">
              <div>
                <h3 className="customer-booking__sheet-title">{request.serviceName}</h3>
                <p className="customer-booking__sheet-meta">
                  <span>{request.reference}</span>
                  <span className="customer-booking__status" data-status={request.status}>
                    {STATUS_LABELS[request.status] || request.status}
                  </span>
                </p>
              </div>
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setDetailOpen(false)}>
                <Close size={14} /> {t('common.close')}
              </button>
            </div>

      <TripSummary request={request} />

      {request.pickupCoverageState && (
        <p className="hint" role="status">
          {t(request.pickupCoverageState === 'pending'
            ? 'card.pickupCoveragePending'
            : request.pickupCoverageState === 'approved'
              ? 'card.pickupCoverageConfirmed'
              : 'card.pickupCoverageDeclined')}
          {request.pickupCoverageState === 'declined' && <> {t('card.pickupCoverageDeclinedText')}</>}
        </p>
      )}

      <PaymentStatus request={request} processing={paymentState?.processing} />

      {amountDue && (
        <div className="amount-due" role="status">
          <strong>Amount due: {formatRate(request.priceAmount)}</strong>
          <span>
            {request.paymentMethod === 'online'
              ? <>Pay online{request.paymentDeadline && <> by {formatTripDateTime(request.paymentDeadline)} (Hyderabad time) · {timeLeft(request.paymentDeadline)}</>}</>
              : t('card.payAfterTripText')}
          </span>
        </div>
      )}

      {request.paymentMethod && (
        <div className="request__actions">
          <button type="button" ref={invoiceButtonRef} className="btn btn--ghost btn--small" onClick={openInvoice}>
            {t('card.viewInvoice')}
          </button>
        </div>
      )}

      {invoiceOpen && (
        <div className="invoice-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) closeInvoice(); }}>
          <div className="invoice-sheet" role="dialog" aria-modal="true" aria-label={`${t('card.invoiceWord')} ${request.reference}`}>
            <div className="admin-panel__head">
              <div>
                <h3>{t('card.invoiceWord')} {request.reference}</h3>
                <p>{t('card.invoiceBrand')}</p>
              </div>
              <div className="request__actions">
                <button type="button" className="btn btn--small invoice-print-btn" onClick={printInvoice} disabled={!invoice}>{t('card.print')}</button>
                <button type="button" className="btn btn--ghost btn--small" onClick={closeInvoice}>{t('common.close')}</button>
              </div>
            </div>
            {invoiceError && <p className="alert" role="alert">{invoiceError}</p>}
            {!invoice && !invoiceError && <p className="loading-note" role="status">{t('card.loadingInvoice')}</p>}
            {invoice && (
              <>
                <dl className="jobfacts">
                  <div><dt>{t('card.customer')}</dt><dd>{invoice.customerName}</dd></div>
                  <div><dt>{t('booking.service')}</dt><dd>{invoice.serviceName}</dd></div>
                  <div><dt>{t('card.booked')}</dt><dd>{invoice.createdAt ? formatDate(new Date(invoice.createdAt)) : ''}</dd></div>
                  <div><dt>{t('card.status')}</dt><dd>{STATUS_LABELS[invoice.status] || invoice.status}</dd></div>
                  {invoice.schedule.pickupAt && (
                    <div><dt>{t('answers.pickupWord')}</dt><dd>{formatTripDateTime(invoice.schedule.pickupAt)}</dd></div>
                  )}
                  {invoice.schedule.pickupAddress && (
                    <div><dt>{t('review.pickupAddress')}</dt><dd>{invoice.schedule.pickupAddress}</dd></div>
                  )}
                  {invoice.schedule.destination && (
                    <div><dt>{t('review.destination')}</dt><dd>{invoice.schedule.destination}</dd></div>
                  )}
                </dl>
                <h4>{t('card.priceBreakdown')}</h4>
                <dl className="jobfacts">
                  {invoice.pricing.quote && (
                    <>
                      <div><dt>{t('card.hourlyRate')}</dt><dd>{formatRate(invoice.pricing.quote.rateAmount)} × {invoice.pricing.quote.quantity} {invoice.pricing.quote.rateUnit}{invoice.pricing.quote.quantity === 1 ? '' : 's'}</dd></div>
                      <div><dt>{t('card.duration')}</dt><dd>{formatDuration(invoice.pricing.quote.durationMinutes)}</dd></div>
                    </>
                  )}
                  {invoice.pricing.tripAreaLabel && (
                    <div><dt>{t('card.tripCategory')}</dt><dd>{invoice.pricing.tripAreaLabel}</dd></div>
                  )}
                  {invoice.pricing.ratePerKmPaise != null && (
                    <div><dt>{t('review.distanceRate')}</dt><dd>{formatDistanceRate(invoice.pricing.ratePerKmPaise)} billed on actual distance</dd></div>
                  )}
                  {invoice.pricing.approxDistanceKm != null && (
                    <div><dt>{t('review.approxDistance')}</dt><dd>{invoice.pricing.approxDistanceKm} km (estimate only)</dd></div>
                  )}
                  <div><dt>{t('card.bookingPrice')}</dt><dd>{formatRate(invoice.priceAmount)}</dd></div>
                </dl>
                <h4>{t('services.payment')}</h4>
                <PaymentStatus request={{
                  paymentMethod: invoice.payment.method,
                  paymentStatus: invoice.payment.status,
                  paymentDeadline: invoice.payment.deadline
                }} />
                <dl className="jobfacts">
                  {invoice.payment.paidAt && (
                    <div><dt>{t('card.paidOn')}</dt><dd>{formatTripDateTime(invoice.payment.paidAt)}</dd></div>
                  )}
                  {invoice.payment.deadline && invoice.payment.status !== 'paid' && (
                    <div><dt>{t('payStatus.payBy')}</dt><dd>{formatTripDateTime(invoice.payment.deadline)} (Hyderabad time)</dd></div>
                  )}
                </dl>
              </>
            )}
          </div>
        </div>
      )}

      {request.paymentMethod === 'online' && (
        <>
          {paymentState?.message && <p className="hint" role="status">{paymentState.message}</p>}
          {(!finished || showRefresh) && (
            <div className="request__actions">
              {!finished && request.paymentStatus === 'online_pending' && paymentState?.retryAvailable !== false && (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={payment.busy != null}
                  onClick={() => payment.act(request.id, true)}
                >
                  {t('card.continuePayment')}
                </button>
              )}
              {showRefresh && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  disabled={payment.busy != null}
                  onClick={() => payment.act(request.id, false)}
                >
                  {payment.busy === request.id ? t('card.checkingPayment') : t('card.refreshPaymentStatus')}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {request.employee && (
        <div className="customer-booking__professional">
          <span className="customer-booking__professional-avatar" aria-hidden="true"><User size={16} /></span>
          <div>
            <small>{t('card.yourProfessional')}</small>
            <strong>{request.employee.displayName}</strong>
          </div>
          {request.status !== 'completed' && request.employee.phone && (
            <a className="customer-booking__professional-call" href={`tel:${request.employee.phone}`}>
              <Phone size={14} /> {t('card.call')}
            </a>
          )}
        </div>
      )}

      {request.tripOtp && ['accepted', 'in_progress'].includes(request.status) && (
        <div className="trip-otp" role="status">
          <strong>{t('card.shareOtp')}</strong> {request.tripOtp}
          <span className="hint">{t('card.otpHint')}</span>
        </div>
      )}

      {request.driverLocation && ['accepted', 'in_progress'].includes(request.status) && (
        <p className="request__meta" role="status">
          <Pin size={14} /> {t('card.driverLocationShared')}{' '}
          {request.driverLocation.sharedAt ? formatTripDateTime(request.driverLocation.sharedAt) : ''}
          {request.driverLocation.sharedAt
            && Date.now() - new Date(request.driverLocation.sharedAt).getTime() > 5 * 60_000
            && <> ({t('card.driverLocationStale')})</>}
          {' · '}
          <a
            href={`https://www.google.com/maps?q=${request.driverLocation.lat},${request.driverLocation.lng}`}
            target="_blank"
            rel="noreferrer"
          >
            {t('card.viewDriverLocation')}
          </a>
        </p>
      )}

      {request.timeline && (
        <div className="booking-timeline">
          <ol>
            {request.timeline.map((step) => (
              <li key={step.key} data-reached={Boolean(step.at)}>
                <span className="booking-timeline__dot" aria-hidden="true">
                  {step.at && <Check size={11} />}
                </span>
                <span className="booking-timeline__label">{step.label}</span>
                {step.at && <time dateTime={step.at}>{formatTripDateTime(step.at)}</time>}
              </li>
            ))}
          </ol>
        </div>
      )}

      <p className="customer-booking__progress" role="status">
        <Car size={16} aria-hidden="true" />
        <span>{nextStepText(request)}{waitingText(request) ? ` ${waitingText(request)}` : ''}</span>
      </p>

      {!finished && (
        <div className="request__actions">
          <a className="btn btn--ghost btn--small" href={OFFICE_PHONE_TEL}><Phone size={14} /> {t('card.callCoordinator')}</a>
          <Link className="btn btn--ghost btn--small" to={helpUrl}><Help size={14} /> {t('card.getHelp')}</Link>
          {request.status === 'new' && (
            <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
              onClick={() => { setActionError(''); setDialog('edit'); }}>{t('card.editBooking')}</button>
          )}
          {CANCELLABLE.includes(request.status) && (
            <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
              onClick={() => { setActionError(''); setDialog('cancel'); }}>{t('card.cancelBooking')}</button>
          )}
          {request.status !== 'cancelled' && (
            <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
              onClick={() => { setActionError(''); setDialog('issue'); }}><Flag size={14} /> {t('card.reportIssue')}</button>
          )}
        </div>
      )}

      {['accepted', 'in_progress'].includes(request.status) && (
        request.paymentStatus === 'paid' ? (
          <p className="hint" role="status">{t('card.extendHint')}</p>
        ) : (
          <div className="customer-booking__extend">
            <label>
              {t('card.extendBy')}
              <select value={extendHours} onChange={(event) => setExtendHours(event.target.value)} aria-label={t('card.extraHours')}>
                <option value="1">{t('card.oneHour')}</option>
                <option value="2">{t('card.twoHours')}</option>
                <option value="3">{t('card.threeHours')}</option>
              </select>
            </label>
            <button type="button" className="btn btn--dark btn--small" disabled={actionBusy} onClick={doExtend}>
              {t('card.extendTrip')}
            </button>
          </div>
        )
      )}

      {finished && (
        <div className="request__actions">
          <button type="button" className="btn btn--small" disabled={actionBusy} onClick={doRebook}>{t('booking.bookAgain')}</button>
          {request.status === 'completed' && (
            <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
              onClick={() => { setActionError(''); setDialog('rate'); }}>
              {request.myRating ? `${t('card.yourRatingPrefix')} ${request.myRating.stars}/5 ${t('card.updateTail')}` : t('card.rateThisTrip')}
            </button>
          )}
          {request.status !== 'cancelled' && (
            <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
              onClick={() => { setActionError(''); setDialog('issue'); }}><Flag size={14} /> {t('card.reportIssue')}</button>
          )}
          <Link className="btn btn--ghost btn--small" to={helpUrl}><Help size={14} /> {t('card.getHelp')}</Link>
        </div>
      )}

      {dialog && (
        <div className="invoice-overlay" role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget && !actionBusy) setDialog(null); }}>
          <div className="invoice-sheet" role="dialog" aria-modal="true" aria-label={`${request.reference} ${dialog === 'cancel' ? t('common.cancel') : dialog === 'edit' ? t('common.edit') : dialog === 'rate' ? t('card.rateThisTrip') : t('card.reportIssue')}`}>
            <div className="admin-panel__head">
              <h3>
                {dialog === 'cancel' && `${t('common.cancel')} ${request.reference}`}
                {dialog === 'edit' && `${t('common.edit')} ${request.reference}`}
                {dialog === 'rate' && t('card.rateThisTrip')}
                {dialog === 'issue' && t('card.reportIssue')}
              </h3>
              <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
                onClick={() => setDialog(null)}>{t('common.close')}</button>
            </div>
            {actionError && <p className="alert" role="alert">{actionError}</p>}

            {dialog === 'cancel' && (
              <form onSubmit={(event) => { event.preventDefault(); doCancel(); }}>
                <p>{refundCopy} {t('card.cannotRestart')}</p>
                <div className="field">
                  <label htmlFor={`cancel-reason-${request.id}`}>{t('card.reasonOptional')}</label>
                  <textarea id={`cancel-reason-${request.id}`} value={cancelReason} maxLength={500}
                    onChange={(event) => setCancelReason(event.target.value)} />
                </div>
                <div className="request__actions">
                  <button type="submit" className="btn btn--small" disabled={actionBusy}>
                    {actionBusy ? t('card.cancelling') : t('card.confirmCancel')}
                  </button>
                  <button type="button" className="btn btn--ghost btn--small" disabled={actionBusy}
                    onClick={() => setDialog(null)}>{t('card.keepBooking')}</button>
                </div>
              </form>
            )}

            {dialog === 'edit' && (
              <form onSubmit={(event) => { event.preventDefault(); doEdit(); }}>
                <p className="hint">{t('card.editUntilAssigned')}</p>
                <div className="field">
                  <label htmlFor={`edit-pickup-${request.id}`}>{t('review.pickupAddress')}</label>
                  <textarea id={`edit-pickup-${request.id}`} value={editForm.pickupAddress}
                    onChange={(event) => setEditForm((f) => ({ ...f, pickupAddress: event.target.value }))} />
                </div>
                <div className="field">
                  <label htmlFor={`edit-dest-${request.id}`}>{t('review.destination')}</label>
                  <textarea id={`edit-dest-${request.id}`} value={editForm.destination}
                    onChange={(event) => setEditForm((f) => ({ ...f, destination: event.target.value }))} />
                </div>
                {scheduled.date && (
                  <div className="form__row">
                    <div className="field">
                      <label htmlFor={`edit-date-${request.id}`}>{t('booking.pickupDate')}</label>
                      <input id={`edit-date-${request.id}`} type="date" value={editForm.scheduleDate}
                        onChange={(event) => setEditForm((f) => ({ ...f, scheduleDate: event.target.value }))} />
                    </div>
                    <div className="field">
                      <label htmlFor={`edit-time-${request.id}`}>{t('booking.pickupTime')}</label>
                      <input id={`edit-time-${request.id}`} type="time" value={editForm.scheduleTime}
                        onChange={(event) => setEditForm((f) => ({ ...f, scheduleTime: event.target.value }))} />
                    </div>
                  </div>
                )}
                <div className="field">
                  <label htmlFor={`edit-qty-${request.id}`}>{t('card.hours')}</label>
                  <input id={`edit-qty-${request.id}`} type="number" min="1" max="24" value={editForm.quantity}
                    onChange={(event) => setEditForm((f) => ({ ...f, quantity: Number(event.target.value) }))} />
                </div>
                <div className="field">
                  <label htmlFor={`edit-note-${request.id}`}>{t('card.customerNote')}</label>
                  <textarea id={`edit-note-${request.id}`} value={editForm.customerNote} maxLength={2000}
                    onChange={(event) => setEditForm((f) => ({ ...f, customerNote: event.target.value }))} />
                </div>
                <div className="request__actions">
                  <button type="submit" className="btn btn--small" disabled={actionBusy}>
                    {actionBusy ? t('rider.saving') : t('common.saveChanges')}
                  </button>
                </div>
              </form>
            )}

            {dialog === 'rate' && (
              <form onSubmit={(event) => { event.preventDefault(); doRate(); }}>
                <div className="field">
                  <span>{t('card.yourRating')}</span>
                  <div className="rating-stars" role="radiogroup" aria-label={t('card.starRating')}>
                    {[1, 2, 3, 4, 5].map((value) => (
                      <button key={value} type="button" role="radio" aria-checked={stars === value}
                        aria-label={`${value} ${value === 1 ? t('card.starWord') : t('card.starsWord')}`}
                        className="rating-star" data-active={stars >= value}
                        onClick={() => setStars(value)}>★</button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span>{t('card.whatStoodOut')}</span>
                  <div className="rating-tags">
                    {RATING_TAGS.map(([value, label]) => (
                      <button key={value} type="button" className="chip" aria-pressed={ratingTags.includes(value)}
                        onClick={() => setRatingTags((current) =>
                          current.includes(value) ? current.filter((tag) => tag !== value) : [...current, value])}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={`rate-note-${request.id}`}>{t('card.noteOptional')}</label>
                  <textarea id={`rate-note-${request.id}`} value={ratingNote} maxLength={500}
                    onChange={(event) => setRatingNote(event.target.value)} />
                </div>
                <div className="request__actions">
                  <button type="submit" className="btn btn--small" disabled={actionBusy || !stars}>
                    {actionBusy ? t('rider.saving') : (request.myRating ? t('card.updateRating') : t('card.submitRating'))}
                  </button>
                </div>
              </form>
            )}

            {dialog === 'issue' && (
              <form onSubmit={(event) => { event.preventDefault(); doReportIssue(); }}>
                <div className="field">
                  <label htmlFor={`issue-cat-${request.id}`}>{t('card.category')}</label>
                  <select id={`issue-cat-${request.id}`} value={issueCategory}
                    onChange={(event) => setIssueCategory(event.target.value)}>
                    {ISSUE_CATEGORIES.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`issue-detail-${request.id}`}>{t('card.whatHappened')}</label>
                  <textarea id={`issue-detail-${request.id}`} value={issueDetail} required maxLength={2000}
                    onChange={(event) => setIssueDetail(event.target.value)} />
                </div>
                <div className="request__actions">
                  <button type="submit" className="btn btn--small" disabled={actionBusy || !issueDetail.trim()}>
                    {actionBusy ? t('card.reporting') : t('card.reportIssue')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <div className="customer-booking__details">
        <h4>{t('card.bookingDetails')}</h4>
        <AnswerList request={request} />
      </div>
          </div>
        </div>
      )}
    </li>
  );
}
