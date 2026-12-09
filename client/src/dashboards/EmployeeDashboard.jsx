import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Briefcase, Check, Clock, Inbox, Phone, Pin } from '../components/Icons.jsx';
import DashboardLayout, { DashboardJump } from './DashboardLayout.jsx';
import DashboardMetric from './DashboardMetric.jsx';
import EmployeeAvailability from './EmployeeAvailability.jsx';
import { api, formatDuration, formatRate } from '../api.js';
import AnswerList from './AnswerList.jsx';
import PaymentStatus from './PaymentStatus.jsx';
import TripSummary from './TripSummary.jsx';
import './employee.css';

const ACTIVE_BADGES = {
  accepted: { label: 'Accepted', modifier: 'confirmed' },
  in_progress: { label: 'In progress', modifier: 'confirmed' }
};

const HISTORY_BADGES = {
  declined: { label: 'Declined', modifier: 'cancelled' },
  cancelled: { label: 'Withdrawn', modifier: 'cancelled' },
  completed: { label: 'Completed', modifier: 'completed' }
};

function historyBadge(item) {
  if (item.request?.status === 'completed') return HISTORY_BADGES.completed;
  if (item.request?.status === 'cancelled') return HISTORY_BADGES.cancelled;
  return HISTORY_BADGES[item.status] || { label: item.status, modifier: '' };
}

function timeOf(value) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const context = new Ctx();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.4);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.42);
    oscillator.onended = () => context.close().catch(() => {});
  } catch {
    // Browsers block audio until a gesture; that is fine.
  }
}

function JobFacts({ request, assignedAt }) {
  return (
    <dl className="jobfacts">
      <div>
        <dt>Area</dt>
        <dd>{request.area?.name || 'Not specified'}</dd>
      </div>
      <div>
        <dt>Customer</dt>
        <dd>{request.customer?.displayName || request.customer?.username || 'Customer'}</dd>
      </div>
      <div>
        <dt>{request.driverBookingSnapshot?.pricing ? 'Hourly subtotal' : 'Price'}</dt>
        <dd>{formatRate(request.priceAmount)}</dd>
      </div>
      <div>
        <dt>Duration</dt>
        <dd>{formatDuration(request.durationMinutes)}</dd>
      </div>
      {assignedAt && (
        <div>
          <dt>Assigned</dt>
          <dd>{new Date(assignedAt).toLocaleString('en-IN')}</dd>
        </div>
      )}
    </dl>
  );
}

function DeclineControl({ id, busy, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  if (!open) {
    return (
      <button
        type="button"
        className="btn btn--ghost btn--small btn--danger"
        onClick={() => setOpen(true)}
        disabled={busy}
      >
        Decline
      </button>
    );
  }

  return (
    <div className="decline">
      <div className="field">
        <label htmlFor={`decline-note-${id}`}>
          Reason <span className="hint">(optional)</span>
        </label>
        <textarea
          id={`decline-note-${id}`}
          autoFocus
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Let the office know why, e.g. already booked that day."
        />
      </div>
      <div className="jobactions">
        <button
          type="button"
          className="btn btn--danger btn--small"
          onClick={() => onConfirm(note)}
          disabled={busy}
        >
          Confirm decline
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function badgeClass(modifier) {
  return modifier ? `badge badge--${modifier}` : 'badge';
}

function ActiveJob({ item, onStart, onComplete, busy, failure }) {
  const [confirming, setConfirming] = useState(false);
  const { request } = item;
  const badge = ACTIVE_BADGES[request.status] || { label: request.status, modifier: '' };
  const { pickupPin, trip } = request.driverBookingSnapshot ?? {};
  const phone = trip?.riderContact?.phone?.replace(/[^\d+]/g, '');
  const pickup = pickupPin ? `${pickupPin.lat},${pickupPin.lng}` : trip?.pickupAddress;
  return (
    <li className="request job">
      <div className="request__head">
        <div>
          <strong>{request.serviceName}</strong>
          <span className="muted"> · {request.reference}</span>
        </div>
        <span className={badgeClass(badge.modifier)}>{badge.label}</span>
      </div>
      <TripSummary request={request} />
      <JobFacts request={request} />
      <PaymentStatus request={request} />
      {(phone || pickup) && <div className="jobactions">
        {phone && <a className="btn btn--ghost btn--small" href={`tel:${phone}`}><Phone /> Call rider</a>}
        {pickup && <a className="btn btn--ghost btn--small" target="_blank" rel="noreferrer"
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickup)}`}><Pin /> Open pickup in Maps</a>}
      </div>}
      <details className="dashboard-details">
        <summary>Job details</summary>
        <AnswerList request={request} />
      </details>
      {failure && <p className="alert" role="alert">{failure}</p>}
      {confirming ? (
        <div className="dashboard-confirm">
          <p>Complete {request.reference}? The customer will see the job is finished.</p>
          <div className="jobactions">
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => onComplete(item)}>Confirm completion</button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setConfirming(false)}>Go back</button>
          </div>
        </div>
      ) : (
        <div className="jobactions">
          {request.status === 'accepted' && (
            <button type="button" className="btn btn--small" onClick={() => onStart(item)} disabled={busy}>Start job</button>
          )}
          <button type="button" className={`btn btn--small${request.status === 'accepted' ? ' btn--ghost' : ''}`}
            onClick={() => setConfirming(true)} disabled={busy}>Mark completed</button>
        </div>
      )}
    </li>
  );
}

function RecentJob({ item }) {
  const badge = historyBadge(item);
  return (
    <li className="request job job--compact">
      <div className="request__head">
        <div>
          <strong>{item.request.serviceName}</strong>
          <span className="muted">
            {' '}· {item.request.reference} · {new Date(item.assignedAt).toLocaleDateString('en-IN')}
          </span>
        </div>
        <span className={badgeClass(badge.modifier)}>{badge.label}</span>
      </div>
      {item.request.driverBookingSnapshot?.pricing && (
        <details className="dashboard-details">
          <summary>Booking details</summary>
          <AnswerList request={item.request} />
        </details>
      )}
      {item.note && <p className="muted request__meta">Note: {item.note}</p>}
    </li>
  );
}

export default function EmployeeDashboard({ token, user, onSignOut }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [lastChecked, setLastChecked] = useState(null);
  const [actionError, setActionError] = useState(null);
  const { hash } = useLocation();
  const [busyId, setBusyId] = useState(null);
  const knownPending = useRef(new Set());
  const hasLoaded = useRef(false);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const result = await api('/employee/assignments', { token });
      if (version !== loadVersion.current) return;
      const ids = result.pending.map((item) => item.id);
      const fresh = ids.filter((id) => !knownPending.current.has(id));
      knownPending.current = new Set(ids);

      if (hasLoaded.current && fresh.length) playBeep();
      hasLoaded.current = true;

      setData(result);
      setLastChecked(new Date());
      setError('');
    } catch (loadError) {
      if (version === loadVersion.current) setError(loadError.message);
    }
  }, [token]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 10000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      loadVersion.current += 1;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  const pending = data?.pending ?? [];
  const active = data?.active ?? [];
  const history = data?.history ?? [];
  const loaded = data !== null;
  const primary = pending.length ? { to: '#job-offers', label: 'Review offers' }
    : active.length ? { to: '#current-jobs', label: 'View current jobs' }
    : { to: '#availability', label: 'Manage availability' };

  useEffect(() => {
    document.title = pending.length ? `(${pending.length}) New job · OnMyAssist` : 'Driver dashboard: OnMyAssist';
  }, [pending.length]);

  useEffect(() => {
    if (!loaded || !['#job-offers', '#current-jobs', '#job-history'].includes(hash)) return;
    const section = document.getElementById(hash.slice(1));
    section?.focus({ preventScroll: true });
    section?.scrollIntoView();
  }, [hash, loaded]);

  async function act(item, action, body) {
    setBusyId(item.id);
    setActionError(null);
    try {
      await api(`/employee/assignments/${item.id}/${action}`, {
        method: 'POST',
        token,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (failure) {
      setActionError({ id: item.id, message: failure.message });
    } finally {
      await load();
      setBusyId(null);
    }
  }

  return (
    <DashboardLayout
      user={user}
      workspace="Driver workspace"
      roleLabel="Driver"
      title="Your assignments"
      intro="Review new offers, manage current jobs, and check your assignment history."
      action={<Link to={primary.to} className="btn dashboard-primary">
        {primary.label} <ArrowRight size={17} />
      </Link>}
      onSignOut={onSignOut}
      navigation={
        <>
          <DashboardJump to="#job-offers"><Inbox size={18} /> New offers</DashboardJump>
          <DashboardJump to="#current-jobs"><Briefcase size={18} /> Current jobs</DashboardJump>
          <DashboardJump to="#availability"><Clock size={18} /> Availability</DashboardJump>
          <DashboardJump to="#job-history"><Check size={18} /> Job history</DashboardJump>
        </>
      }
    >
      <div className="admin-overview">
        <section className="admin-metrics dashboard-metrics--three"
          aria-label="Assignment summary" aria-busy={!data && !error}>
          <DashboardMetric to="#job-offers" icon={Inbox} label="New offers" value={data ? pending.length : null}
            detail="Awaiting reply" tone="gold" />
          <DashboardMetric to="#current-jobs" icon={Briefcase} label="Current jobs" value={data ? active.length : null}
            detail={data ? `${active.filter((item) => item.request.status === 'in_progress').length} in progress` : 'Accepted or in progress'} />
          <DashboardMetric to="#job-history" icon={Check} label="Completed"
            value={data ? history.filter((item) => item.request.status === 'completed').length : null}
            detail="Job history" tone="navy" />
        </section>

        <p className="visually-hidden" role="status">
          {loaded ? `${pending.length} ${pending.length === 1 ? 'offer' : 'offers'} awaiting reply.` : ''}
        </p>

        {error && <div className="dashboard-feedback">
          <p className="alert" role="alert">{error}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={load}>Try again</button>
        </div>}
        {!data && !error && <p className="admin-panel muted" role="status">Loading your jobs…</p>}

        {data && (
          <>
            <section className="admin-panel employee-panel" id="job-offers" tabIndex={-1}>
              <div className="admin-panel__head">
                <div><h2>New offers</h2><p>Assignments waiting for your answer</p></div>
                <span className="jobcheck muted">
                  {lastChecked ? `Last checked ${timeOf(lastChecked)}` : 'Checking…'}
                </span>
              </div>

              {pending.length === 0 ? (
                <p className="dashboard-empty">New offers will appear here when dispatch assigns you a job.</p>
              ) : (
                <ul className="request-list">
                  {pending.map((item) => (
                    <li className="request job" key={item.id}>
                      <div className="request__head">
                        <div>
                          <strong>{item.request.serviceName}</strong>
                          <span className="muted"> · {item.request.reference}</span>
                        </div>
                        <span className="badge badge--new">New offer</span>
                      </div>
                      <TripSummary request={item.request} />
                      <JobFacts request={item.request} assignedAt={item.assignedAt} />
                      <PaymentStatus request={item.request} />
                      {actionError?.id === item.id && <p className="alert" role="alert">{actionError.message}</p>}
                      <details className="dashboard-details">
                        <summary>Job details</summary>
                        <AnswerList request={item.request} />
                      </details>
                      <div className="jobactions">
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => act(item, 'accept')}
                          disabled={busyId !== null}
                        >
                          Accept job
                        </button>
                        <DeclineControl
                          id={item.id}
                          busy={busyId !== null}
                          onConfirm={(note) => act(item, 'decline', { note })}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="admin-panel employee-panel" id="current-jobs" tabIndex={-1}>
              <div className="admin-panel__head"><div><h2>Current jobs</h2><p>Accepted assignments and jobs in progress</p></div></div>
              {active.length === 0 ? (
                <p className="dashboard-empty">Accept an offer to see it here.</p>
              ) : (
                <ul className="request-list">
                  {active.map((item) => (
                    <ActiveJob
                      key={item.id}
                      item={item}
                      busy={busyId !== null}
                      onStart={(job) => act(job, 'start')}
                      onComplete={(job) => act(job, 'complete')}
                      failure={actionError?.id === item.id ? actionError.message : ''}
                    />
                  ))}
                </ul>
              )}
            </section>

          </>
        )}
        <EmployeeAvailability token={token} />
        {data && (
          <section className="admin-panel employee-panel" id="job-history" tabIndex={-1}>
            <div className="admin-panel__head"><div><h2>Job history</h2><p>Past assignments and your replies</p></div></div>
            {history.length === 0 ? (
              <p className="dashboard-empty">Past assignments will appear here.</p>
            ) : (
              <ul className="request-list">
                {history.map((item) => (
                  <RecentJob key={item.id} item={item} />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
