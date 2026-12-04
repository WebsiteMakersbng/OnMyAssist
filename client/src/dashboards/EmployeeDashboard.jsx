import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Calendar, Check, Clock, Inbox } from '../components/Icons.jsx';
import DashboardLayout from './DashboardLayout.jsx';
import DashboardMetric from './DashboardMetric.jsx';
import EmployeeAvailability from './EmployeeAvailability.jsx';
import { api, formatDuration, formatRate } from '../api.js';
import AnswerList from './AnswerList.jsx';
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

function ActiveJob({ item, onStart, onComplete, busy }) {
  const badge = ACTIVE_BADGES[item.request.status] || { label: item.request.status, modifier: '' };
  return (
    <li className="request job">
      <div className="request__head">
        <div>
          <strong>{item.request.serviceName}</strong>
          <span className="muted"> · {item.request.reference}</span>
        </div>
        <span className={badgeClass(badge.modifier)}>{badge.label}</span>
      </div>
      <JobFacts request={item.request} assignedAt={item.assignedAt} />
      <details className="dashboard-details">
        <summary>Job details</summary>
        <AnswerList request={item.request} />
      </details>
      <div className="jobactions">
        {item.request.status === 'accepted' && (
          <button type="button" className="btn btn--small" onClick={() => onStart(item)} disabled={busy}>
            Start job
          </button>
        )}
        {['accepted', 'in_progress'].includes(item.request.status) && (
          <button type="button" className="btn btn--ghost btn--small" onClick={() => onComplete(item)} disabled={busy}>
            Mark completed
          </button>
        )}
      </div>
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
  const [dismissed, setDismissed] = useState(() => new Set());
  const [modalDeclining, setModalDeclining] = useState(false);
  const [modalNote, setModalNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const knownPending = useRef(new Set());
  const hasLoaded = useRef(false);
  const dialogRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const result = await api('/employee/assignments', { token });
      const ids = result.pending.map((item) => item.id);
      const fresh = ids.filter((id) => !knownPending.current.has(id));
      knownPending.current = new Set(ids);

      if (hasLoaded.current && fresh.length) {
        setDismissed(new Set());
        playBeep();
      }
      hasLoaded.current = true;

      setData(result);
      setLastChecked(new Date());
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    }
  }, [token]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 10000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  const pending = data?.pending ?? [];
  const active = data?.active ?? [];
  const history = data?.history ?? [];
  const modalItem = useMemo(
    () => pending.find((item) => !dismissed.has(item.id)) || null,
    [pending, dismissed]
  );
  const modalIndex = modalItem ? pending.findIndex((item) => item.id === modalItem.id) + 1 : 0;

  useEffect(() => {
    if (!pending.length) return undefined;
    document.title = `(${pending.length}) New job · OnMyAssist`;
    return () => {
      document.title = 'Employee dashboard: OnMyAssist';
    };
  }, [pending.length]);

  const dismissModal = useCallback(() => {
    setDismissed(new Set(pending.map((item) => item.id)));
    setModalDeclining(false);
  }, [pending]);

  useEffect(() => {
    if (!modalItem) return undefined;
    setModalDeclining(false);
    setModalNote('');
    setActionError('');
    const dialog = dialogRef.current;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, [modalItem?.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.querySelector(modalDeclining ? 'textarea' : '[data-primary-action]')?.focus();
    }
  }, [modalItem?.id, modalDeclining]);

  async function act(item, action, body) {
    setBusyId(item.id);
    setActionError('');
    try {
      await api(`/employee/assignments/${item.id}/${action}`, {
        method: 'POST',
        token,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (actionFailure) {
      setActionError(actionFailure.message);
    } finally {
      setBusyId(null);
      await load();
    }
  }

  function completeJob(item) {
    if (window.confirm('Mark this job as completed? The customer will see it finished.')) {
      act(item, 'complete');
    }
  }

  return (
    <DashboardLayout
      user={user}
      workspace="Assignments"
      roleLabel="Employee"
      title="Your assignments"
      intro="Review new offers, manage current jobs, and check your assignment history."
      onSignOut={onSignOut}
      navigation={
        <>
          <Link to="#assignment-summary"><Calendar size={18} /> Overview</Link>
          <Link to="#availability"><Clock size={18} /> Availability</Link>
          <Link to="#job-offers"><Inbox size={18} /> New offers</Link>
          <Link to="#current-jobs"><Briefcase size={18} /> Current jobs</Link>
          <Link to="#job-history"><Check size={18} /> Job history</Link>
        </>
      }
    >
      <div className="admin-overview">
        <section id="assignment-summary" className="admin-metrics employee-metrics"
          aria-label="Assignment summary" aria-busy={!data && !error}>
          <DashboardMetric to="#job-offers" icon={Inbox} label="New offers" value={data ? pending.length : null}
            detail="Awaiting reply" tone="gold" />
          <DashboardMetric to="#current-jobs" icon={Briefcase} label="Current jobs" value={data ? active.length : null}
            detail={data ? `${active.filter((item) => item.request.status === 'in_progress').length} in progress` : 'Accepted or in progress'} />
          <DashboardMetric to="#job-history" icon={Check} label="Completed"
            value={data ? history.filter((item) => item.request.status === 'completed').length : null}
            detail="Job history" tone="navy" />
        </section>

        <EmployeeAvailability token={token} />

        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}

        {!data && !error && <p className="loading-note">Loading your jobs…</p>}

        {actionError && !modalItem && (
          <p className="alert" role="alert">
            {actionError}
          </p>
        )}

        {data && (
          <>
            <section className="admin-panel employee-panel" id="job-offers">
              <div className="admin-panel__head">
                <div><h2>New offers</h2><p>Assignments waiting for your answer</p></div>
                <span className="jobcheck muted">
                  {lastChecked ? `Last checked ${timeOf(lastChecked)}` : 'Checking…'}
                </span>
              </div>

              {pending.length === 0 ? (
                <p className="muted">No offers waiting. New assignments pop up here automatically.</p>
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
                      <JobFacts request={item.request} assignedAt={item.assignedAt} />
                      <details className="dashboard-details">
                        <summary>Job details</summary>
                        <AnswerList request={item.request} />
                      </details>
                      <div className="jobactions">
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => act(item, 'accept')}
                          disabled={busyId === item.id}
                        >
                          Accept job
                        </button>
                        <DeclineControl
                          id={item.id}
                          busy={busyId === item.id}
                          onConfirm={(note) => act(item, 'decline', { note })}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="admin-panel employee-panel" id="current-jobs">
              <div className="admin-panel__head"><div><h2>Current jobs</h2><p>Accepted assignments and jobs in progress</p></div></div>
              {active.length === 0 ? (
                <p className="muted">You have no current jobs.</p>
              ) : (
                <ul className="request-list">
                  {active.map((item) => (
                    <ActiveJob
                      key={item.id}
                      item={item}
                      busy={busyId === item.id}
                      onStart={(job) => act(job, 'start')}
                      onComplete={completeJob}
                    />
                  ))}
                </ul>
              )}
            </section>

            <section className="admin-panel employee-panel" id="job-history">
              <div className="admin-panel__head"><div><h2>Job history</h2><p>Past assignments and your replies</p></div></div>
              {history.length === 0 ? (
                <p className="muted">You have no past assignments.</p>
              ) : (
                <ul className="request-list">
                  {history.map((item) => (
                    <RecentJob key={item.id} item={item} />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {modalItem && (
        <dialog
          className="jobmodal__dialog"
          aria-labelledby="jobmodal-title"
          ref={dialogRef}
          onCancel={(event) => {
            event.preventDefault();
            dismissModal();
          }}
        >
          <header className="jobmodal__header">
            <span className="jobmodal__icon"><Inbox size={22} /></span>
            <div>
              <p className="jobmodal__count">
                {pending.length > 1 ? `Offer ${modalIndex} of ${pending.length}` : 'New assignment'}
              </p>
              <h2 id="jobmodal-title">{modalItem.request.serviceName}</h2>
              <p className="jobmodal__reference">{modalItem.request.reference}</p>
            </div>
          </header>

          <div className="jobmodal__body">
            <JobFacts request={modalItem.request} assignedAt={modalItem.assignedAt} />
            <h3 className="jobmodal__label">Job details</h3>
            <AnswerList request={modalItem.request} />

            {modalDeclining && (
              <div className="field jobmodal__reason">
                <label htmlFor="jobmodal-decline-note">
                  Reason <span className="hint">(optional)</span>
                </label>
                <textarea
                  id="jobmodal-decline-note"
                  value={modalNote}
                  onChange={(event) => setModalNote(event.target.value)}
                  placeholder="Let the office know why you cannot take this job."
                />
              </div>
            )}
          </div>

          <footer className="jobmodal__footer">
            {actionError && <p className="alert" role="alert">{actionError}</p>}
            <div className="jobactions">
              <button
                type="button"
                className={`btn${modalDeclining ? ' btn--danger' : ''}`}
                data-primary-action
                onClick={() => modalDeclining ? act(modalItem, 'decline', { note: modalNote }) : act(modalItem, 'accept')}
                disabled={busyId === modalItem.id}
              >
                {modalDeclining ? 'Confirm decline' : 'Accept job'}
              </button>
              <button
                type="button"
                className={`btn btn--ghost${modalDeclining ? '' : ' btn--danger'}`}
                onClick={() => setModalDeclining(!modalDeclining)}
                disabled={busyId === modalItem.id}
              >
                {modalDeclining ? 'Back' : 'Decline'}
              </button>
              <button type="button" className="btn btn--ghost jobmodal__later" onClick={dismissModal}>
                Decide later
              </button>
            </div>
          </footer>
        </dialog>
      )}
    </DashboardLayout>
  );
}
