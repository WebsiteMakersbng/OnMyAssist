import { t, useLocale } from '../../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { formatDate, formatDateTime, formatDuration, formatRate } from '../../api.js';
import { Phone, Pin } from '../../components/Icons.jsx';
import AnswerList from '../AnswerList.jsx';
import PaymentStatus from '../PaymentStatus.jsx';
import TripSummary from '../TripSummary.jsx';
import { outcomeOf, OUTCOME_LABELS, OUTCOME_STAGE, shouldShareLocationFix } from './employeeUtils.js';

const ACTIVE_BADGES = {
  accepted: { label: t('outcome.accepted'), modifier: 'confirmed' },
  in_progress: { label: t('outcome.in_progress'), modifier: 'confirmed' }
};

const HISTORY_BADGES = {
  declined: { label: t('outcome.declined'), modifier: t('charts.cancelledLower') },
  cancelled: { label: t('outcome.withdrawn'), modifier: t('charts.cancelledLower') },
  completed: { label: t('status.completed'), modifier: t('chart.completedLower') }
};

function historyBadge(item) {
  if (item.request?.status === 'completed') return HISTORY_BADGES.completed;
  if (item.request?.status === 'cancelled') return HISTORY_BADGES.cancelled;
  return HISTORY_BADGES[item.status] || { label: item.status, modifier: '' };
}

function badgeClass(modifier) {
  return modifier ? `badge badge--${modifier}` : 'badge';
}

export function JobFacts({ request, assignedAt }) {
  useLocale();
  return (
    <dl className="jobfacts">
      <div>
        <dt>{t('review.area')}</dt>
        <dd>{request.area?.name || request.areaName || t('job.notSpecified')}</dd>
      </div>
      <div>
        <dt>{t('job.customer')}</dt>
        <dd>{request.customer?.displayName || request.customer?.username || t('job.customer')}</dd>
      </div>
      <div>
        <dt>{request.driverBookingSnapshot?.pricing ? t('review.hourlySubtotal') : t('job.price')}</dt>
        <dd>{formatRate(request.priceAmount)}</dd>
      </div>
      <div>
        <dt>{t('card.duration')}</dt>
        <dd>{formatDuration(request.durationMinutes)}
          {request.driverBookingSnapshot?.pricing?.extendedHours > 0 && (
            <> (extended by {request.driverBookingSnapshot.pricing.extendedHours}h)</>
          )}
        </dd>
      </div>
      {assignedAt && (
        <div>
          <dt>{t('job.assigned')}</dt>
          <dd>{formatDateTime(assignedAt)}</dd>
        </div>
      )}
    </dl>
  );
}

const DECLINE_NOTE_MAX = 255;

export function DeclineControl({ id, busy, onConfirm }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const declineButtonRef = useRef(null);
  const returnFocusRef = useRef(false);

  useEffect(() => {
    if (!open && returnFocusRef.current) {
      returnFocusRef.current = false;
      declineButtonRef.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        ref={declineButtonRef}
        className="btn btn--ghost btn--small btn--danger"
        onClick={() => setOpen(true)}
        disabled={busy}
      >
        {t('job.decline')}
      </button>
    );
  }

  return (
    <div className="decline">
      <div className="field">
        <label htmlFor={`decline-note-${id}`}>
          {t('job.reason')} <span className="hint">{t('common.optional')}</span>
        </label>
        <textarea
          id={`decline-note-${id}`}
          autoFocus
          maxLength={DECLINE_NOTE_MAX}
          aria-describedby={`decline-count-${id}`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('job.declinePlaceholder')}
        />
        <p className="hint decline__count" id={`decline-count-${id}`}>
          {note.length} / {DECLINE_NOTE_MAX}
        </p>
      </div>
      <div className="jobactions">
        <button
          type="button"
          className="btn btn--danger btn--small"
          onClick={() => onConfirm(note)}
          disabled={busy}
        >
          {t('job.confirmDecline')}
        </button>
        <button type="button" className="btn btn--ghost btn--small" disabled={busy}
          onClick={() => { returnFocusRef.current = true; setOpen(false); }}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function OfferCard({ item, busy, failure, onAccept, onDecline }) {
  useLocale();
  const { request } = item;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!item.expiresAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [item.expiresAt]);

  const expiresMs = item.expiresAt ? new Date(item.expiresAt).getTime() - now : null;
  const expired = expiresMs !== null && Number.isFinite(expiresMs) && expiresMs <= 0;

  return (
    <li className="request job" id={`offer-${item.id}`} tabIndex={-1} aria-busy={busy || undefined}>
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className="muted"> · {request.reference}</span>
        </div>
        <span className="badge badge--new">{t('job.jobOfferTitle')}</span>
      </div>
      {(request.areaName || request.area?.name) && (
        <p className="muted request__meta">Area: {request.areaName || request.area.name}</p>
      )}
      {item.isFavoritePriority && <p className="hint">{t('job.favouritePriority')}</p>}
      {expiresMs !== null && Number.isFinite(expiresMs) && (
        <p className={expired ? 'alert' : 'hint'} role={expired ? 'alert' : 'status'}>
          {expired ? t('job.offerExpired') : `${t('job.expiresIn')} ${formatCountdown(expiresMs)}`}
        </p>
      )}
      <TripSummary request={request} />
      <JobFacts request={request} assignedAt={item.assignedAt} />
      <PaymentStatus request={request} />
      {failure && <p className="alert" role="alert">{failure}</p>}
      <details className="dashboard-details">
        <summary>{t('job.jobDetails')}</summary>
        <AnswerList request={request} />
      </details>
      <div className="jobactions">
        <button
          type="button"
          className="btn btn--small"
          onClick={() => onAccept(item)}
          disabled={busy || expired}
        >
          {t('job.acceptJob')}
        </button>
        <DeclineControl
          id={item.id}
          busy={busy || expired}
          onConfirm={(note) => onDecline(item, note)}
        />
      </div>
    </li>
  );
}

const ISSUE_CATEGORIES = [
  ['complaint', t('card.complaint')], ['no_show', t('job.noShow')], ['late', t('job.lateWord')],
  ['unsafe', t('job.unsafe')], ['payment', t('services.payment')], ['other', t('job.otherWord')]
];

function waNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

// Inline dialog for dispatch messages and issue reports (AUD-012/013).
// `categories` null sends the fixed category (ask dispatch / cancel).
function MessageDialog({ idPrefix, buttonLabel, categories, submitLabel, busy, onSubmit }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState('');
  const [category, setCategory] = useState(categories?.[5]?.[0] || 'other');
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');

  async function send() {
    setError('');
    try {
      await onSubmit({ category: categories ? category : 'other', detail });
      setSent(t('job.sentToDispatch'));
      setDetail('');
      setOpen(false);
    } catch (failure) {
      setError(failure.message || t('job.sendFailed'));
    }
  }

  if (!open) {
    return (
      <span className="jobdialog">
        <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setOpen(true)}>
          {buttonLabel}
        </button>
        {sent && <span className="hint" role="status"> {sent}</span>}
      </span>
    );
  }
  return (
    <div className="decline jobdialog-panel">
      {categories && (
        <div className="field">
          <label htmlFor={`${idPrefix}-category`}>{t('card.category')}</label>
          <select id={`${idPrefix}-category`} value={category} onChange={(event) => setCategory(event.target.value)}>
            {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor={`${idPrefix}-detail`}>{categories ? t('job.detailWord') : t('job.messageWord')}</label>
        <textarea
          id={`${idPrefix}-detail`}
          autoFocus
          maxLength={2000}
          value={detail}
          onChange={(event) => setDetail(event.target.value)}
          placeholder={categories ? t('job.tellDispatch') : t('job.writeMessage')}
        />
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="jobactions">
        <button type="button" className="btn btn--small" disabled={busy || !detail.trim()} onClick={send}>{submitLabel}</button>
        <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setOpen(false)}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

export function ActiveJobCard({ item, busy, failure, onStart, onComplete, onArrive, onAskDispatch, onReportIssue, onRequestCancel, onShareLocation }) {
  useLocale();
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState('');
  const [collectedAmount, setCollectedAmount] = useState('');
  const [collectedMethod, setCollectedMethod] = useState('cash');
  const [otp, setOtp] = useState('');
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState('');
  const watchIdRef = useRef(null);
  const lastFixRef = useRef(null);
  const confirmRef = useRef(null);
  const completeButtonRef = useRef(null);
  const returnFocusRef = useRef(false);

  useEffect(() => {
    if (confirming) {
      confirmRef.current?.focus();
    } else if (returnFocusRef.current) {
      returnFocusRef.current = false;
      completeButtonRef.current?.focus();
    }
  }, [confirming]);

  const offlineDue = item.request.paymentMethod === 'offline' && item.request.paymentStatus === 'offline_due';

  async function handleComplete() {
    const body = {};
    if (offlineDue) { body.collectedAmount = collectedAmount; body.collectedMethod = collectedMethod; }
    if (item.tripOtpRequired) body.otp = otp.trim();
    await onComplete(item, Object.keys(body).length ? body : undefined);
    setResult(`${t('status.completed')} ${item.request.reference}.`);
    setConfirming(false);
  }
  const { request } = item;
  const badge = ACTIVE_BADGES[request.status] || { label: request.status, modifier: '' };
  const { pickupPin, trip } = request.driverBookingSnapshot ?? {};
  const phone = trip?.riderContact?.phone?.replace(/[^\d+]/g, '');
  const pickup = pickupPin ? `${pickupPin.lat},${pickupPin.lng}` : trip?.pickupAddress;
  // Booker contact (AUD-012): only present on active jobs in the payload.
  const bookerPhone = (request.bookerPhone || request.customer?.phone || '').replace(/[^\d+]/g, '');
  const onMyWay = `${t('job.whatsAppPrefix')} ${request.reference}. ${t('job.whatsAppSuffix')}`;

  // Live location share (AUD-051): a throttled geolocation watch that
  // lives only while this card is mounted and toggled on. Permission
  // denial surfaces here and never blocks the other job actions.
  function stopSharing() {
    if (watchIdRef.current != null) {
      navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
  }

  useEffect(() => () => {
    if (watchIdRef.current != null) navigator.geolocation?.clearWatch(watchIdRef.current);
  }, []);

  useEffect(() => {
    if (sharing && !['accepted', 'in_progress'].includes(request.status)) stopSharing();
  }, [sharing, request.status]);

  async function postFix(fix) {
    const now = Date.now();
    if (!shouldShareLocationFix(lastFixRef.current, fix, now)) return;
    lastFixRef.current = { ...fix, at: now };
    try {
      await onShareLocation(item, fix);
    } catch (shareFailure) {
      setShareError(shareFailure.message || t('job.locationUnavailable'));
      if ([404, 409].includes(shareFailure.status)) stopSharing();
    }
  }

  function startSharing() {
    setShareError('');
    if (!navigator.geolocation?.watchPosition) {
      setShareError(t('job.locationUnavailable'));
      return;
    }
    lastFixRef.current = null;
    setSharing(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      ({ coords }) => postFix({
        lat: coords.latitude,
        lng: coords.longitude,
        accuracyM: Number.isFinite(coords.accuracy) ? coords.accuracy : null
      }),
      (geoError) => {
        if (geoError.code === 1) {
          stopSharing();
          setShareError(t('job.locationDenied'));
        } else {
          setShareError(t('job.locationUnavailable'));
        }
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 }
    );
  }
  return (
    <li className="request job" id={`job-${item.id}`} tabIndex={-1} aria-busy={busy || undefined}>
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className="muted"> · {request.reference}</span>
        </div>
        <span className="job-badges">
          {item.arrivedAt && <span className="badge badge--new">{t('job.arrived')}</span>}
          <span className={badgeClass(badge.modifier)}>{badge.label}</span>
        </span>
      </div>
      <TripSummary request={request} />
      <JobFacts request={request} />
      <PaymentStatus request={request} />
      {(phone || pickup || bookerPhone) && <div className="jobactions">
        {phone && <a className="btn btn--ghost btn--small" href={`tel:${phone}`}><Phone /> {t('job.callRider')}</a>}
        {bookerPhone && <a className="btn btn--ghost btn--small" href={`tel:${bookerPhone}`}><Phone /> {t('job.callBooker')}</a>}
        {bookerPhone && (
          <>
            <a className="btn btn--ghost btn--small" href={`sms:${bookerPhone}?&body=${encodeURIComponent(onMyWay)}`}>{t('job.textBooker')}</a>
            <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer"
              href={`https://wa.me/${waNumber(bookerPhone)}?text=${encodeURIComponent(onMyWay)}`}>{t('job.whatsappBooker')}</a>
          </>
        )}
        {pickup && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer"
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickup)}`}><Pin /> {t('job.openPickupMaps')}</a>}
      </div>}
      <div className="jobactions jobactions--dispatch">
        {onAskDispatch && (
          <MessageDialog
            idPrefix={`ask-${item.id}`}
            buttonLabel={t('job.askDispatch')}
            categories={null}
            submitLabel={t('job.sendToDispatch')}
            busy={busy}
            onSubmit={({ detail }) => onAskDispatch(item, 'other', detail)}
          />
        )}
        {onReportIssue && (
          <MessageDialog
            idPrefix={`issue-${item.id}`}
            buttonLabel={t('job.reportIssue')}
            categories={ISSUE_CATEGORIES}
            submitLabel={t('job.reportIssue')}
            busy={busy}
            onSubmit={({ category, detail }) => onReportIssue(item, category, detail)}
          />
        )}
        {onRequestCancel && (
          <MessageDialog
            idPrefix={`cancel-${item.id}`}
            buttonLabel={t('job.requestCancel')}
            categories={null}
            submitLabel={t('job.sendCancelRequest')}
            busy={busy}
            onSubmit={({ detail }) => onRequestCancel(item, detail)}
          />
        )}
      </div>
      {onShareLocation && (
        <div className="jobactions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            aria-pressed={sharing}
            onClick={() => {
              if (sharing) { stopSharing(); setShareError(''); } else { startSharing(); }
            }}
          >
            {sharing ? t('job.stopLocation') : t('job.shareLocation')}
          </button>
          {sharing && <span className="hint" role="status">{t('job.locationSharingHint')}</span>}
        </div>
      )}
      {shareError && <p className="alert" role="alert">{shareError}</p>}
      <details className="dashboard-details">
        <summary>{t('job.jobDetails')}</summary>
        <AnswerList request={request} />
      </details>
      {failure && <p className="alert" role="alert">{failure}</p>}
      {result && <p className="hint" role="status">{result}</p>}
      {confirming ? (
        <div className="dashboard-confirm" ref={confirmRef} tabIndex={-1}>
          <p>Complete {request.reference}? The customer will see the job is finished.</p>
          {item.tripOtpRequired && (
            <div className="field">
              <label htmlFor={`trip-otp-${item.id}`}>{t('job.tripCodeTitle')}</label>
              <input
                id={`trip-otp-${item.id}`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="[0-9]{6}"
                value={otp}
                placeholder={t('job.sixDigitCode')}
                onChange={(event) => setOtp(event.target.value.replace(/[^\d]/g, ''))}
              />
              <p className="hint">{t('job.tripCodeHint')}</p>
            </div>
          )}
          {offlineDue && (
            <>
              <p className="hint">{t('job.offlineCollectText')}</p>
              <div className="field">
                <label htmlFor={`collected-amount-${item.id}`}>{t('job.amountCollected')}</label>
                <input
                  id={`collected-amount-${item.id}`}
                  type="number" min="0.01" step="0.01" required
                  value={collectedAmount}
                  placeholder={String(request.priceAmount)}
                  onChange={(event) => setCollectedAmount(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={`collected-method-${item.id}`}>{t('job.howPaid')}</label>
                <select
                  id={`collected-method-${item.id}`}
                  value={collectedMethod}
                  onChange={(event) => setCollectedMethod(event.target.value)}
                >
                  <option value="cash">{t('job.cash')}</option>
                  <option value="upi">{t('job.upi')}</option>
                  <option value="card">{t('job.cardWord')}</option>
                </select>
              </div>
            </>
          )}
          <div className="jobactions">
            <button type="button" className="btn btn--small" disabled={busy} onClick={handleComplete}>{t('job.confirmCompletion')}</button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy}
              onClick={() => { returnFocusRef.current = true; setConfirming(false); }}>{t('job.goBack')}</button>
          </div>
        </div>
      ) : (
        <div className="jobactions">
          {request.status === 'accepted' && (
            <button type="button" className="btn btn--small" onClick={() => onStart(item)} disabled={busy}>{t('job.startJob')}</button>
          )}
          {!item.arrivedAt && onArrive && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => onArrive(item)} disabled={busy}>{t('job.iHaveArrived')}</button>
          )}
          <button type="button" ref={completeButtonRef} className={`btn btn--small${request.status === 'accepted' ? ' btn--ghost' : ''}`}
            onClick={() => { setCollectedAmount(String(request.priceAmount)); setConfirming(true); }} disabled={busy}>{t('job.markCompleted')}</button>
        </div>
      )}
    </li>
  );
}

export function HistoryJobCard({ item }) {
  useLocale();
  const badge = historyBadge(item);
  const outcome = outcomeOf({ ...item, group: 'history' });
  return (
    <li className="request job job--compact" id={`history-${item.id}`} tabIndex={-1}>
      <div className="request__head">
        <div>
          <strong>{item.request.serviceName}</strong>
          <span className="muted">
            {' '}· {item.request.reference} · {formatDate(item.assignedAt)}
          </span>
        </div>
        <span className={badgeClass(badge.modifier)} data-stage={OUTCOME_STAGE[outcome]}>{badge.label || OUTCOME_LABELS[outcome]}</span>
      </div>
      {item.request.driverBookingSnapshot?.pricing && (
        <details className="dashboard-details">
          <summary>{t('card.bookingDetails')}</summary>
          <AnswerList request={item.request} />
        </details>
      )}
      {item.note && <p className="muted request__meta">Note: {item.note}</p>}
      {item.myRating && (
        <p className="request__meta" role="status">
          Customer rating: {'★'.repeat(item.myRating.stars)}{'☆'.repeat(5 - item.myRating.stars)} ({item.myRating.stars}/5)
          {item.myRating.tags?.length > 0 && <> · {item.myRating.tags.join(', ')}</>}
          {item.myRating.note && <> · “{item.myRating.note}”</>}
        </p>
      )}
    </li>
  );
}
