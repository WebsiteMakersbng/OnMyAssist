import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
        <dt>Price</dt>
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
      <p className="muted request__meta">
        {formatRate(item.request.priceAmount)} · {formatDuration(item.request.durationMinutes)}
        {item.request.area && <> · {item.request.area.name}</>}
      </p>
      <JobFacts request={item.request} assignedAt={item.assignedAt} />
      <AnswerList answers={item.request.answers} />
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
      {item.note && <p className="muted request__meta">Note: {item.note}</p>}
    </li>
  );
}

export default function EmployeeDashboard({ token }) {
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
    const node = dialogRef.current;
    const target = node?.querySelector('[data-autofocus]') || node?.querySelector('button');
    target?.focus();
    return undefined;
  }, [modalItem?.id]);

  useEffect(() => {
    if (!modalItem) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') dismissModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalItem, dismissModal]);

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
    <>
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
          <section className="dash-section">
            <div className="dash-section__head">
              <h2>Waiting for your answer</h2>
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
                    <p className="muted request__meta">
                      {formatRate(item.request.priceAmount)} · {formatDuration(item.request.durationMinutes)}
                      {item.request.area && <> · {item.request.area.name}</>}
                    </p>
                    <JobFacts request={item.request} assignedAt={item.assignedAt} />
                    <AnswerList answers={item.request.answers} />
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

          <section className="dash-section">
            <h2>Current jobs</h2>
            {active.length === 0 ? (
              <p className="muted">Nothing on your plate right now. Accepted jobs show up here.</p>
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

          <section className="dash-section">
            <h2>Recent</h2>
            {history.length === 0 ? (
              <p className="muted">No jobs right now. New assignments pop up here automatically.</p>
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

      {modalItem && (
        <div className="jobmodal">
          <div className="jobmodal__backdrop" aria-hidden="true" />
          <div
            className="jobmodal__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="jobmodal-title"
            ref={dialogRef}
          >
            <p className="jobmodal__count">
              {pending.length > 1 ? `${modalIndex} of ${pending.length}` : 'New assignment'}
            </p>
            <h2 id="jobmodal-title">New job assigned</h2>
            <p className="jobmodal__service">
              {modalItem.request.serviceName}
              <span className="muted"> · {modalItem.request.reference}</span>
            </p>
            <JobFacts request={modalItem.request} assignedAt={modalItem.assignedAt} />
            <p className="jobmodal__label">Job details</p>
            <AnswerList answers={modalItem.request.answers} />

            {actionError && (
              <p className="alert" role="alert">
                {actionError}
              </p>
            )}

            {modalDeclining ? (
              <div className="decline">
                <div className="field">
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
                <div className="jobactions">
                  <button
                    type="button"
                    className="btn btn--danger btn--small"
                    onClick={() => act(modalItem, 'decline', { note: modalNote })}
                    disabled={busyId === modalItem.id}
                  >
                    Confirm decline
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => setModalDeclining(false)}
                    disabled={busyId === modalItem.id}
                  >
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <div className="jobactions">
                <button
                  type="button"
                  className="btn"
                  data-autofocus
                  onClick={() => act(modalItem, 'accept')}
                  disabled={busyId === modalItem.id}
                >
                  Accept job
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--danger"
                  onClick={() => setModalDeclining(true)}
                  disabled={busyId === modalItem.id}
                >
                  Decline
                </button>
              </div>
            )}

            <button type="button" className="text-link jobmodal__later" onClick={dismissModal}>
              Decide later
            </button>
          </div>
        </div>
      )}
    </>
  );
}
