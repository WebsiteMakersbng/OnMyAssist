import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import AnswerList from '../AnswerList.jsx';
import TripSummary from '../TripSummary.jsx';

// Open queue (AUD-046): unassigned bookings an online driver can claim.
// Claiming creates the pending assignment; dispatch offers keep working
// exactly as before for drivers who prefer direct offers.
export default function OpenJobsPanel({ token, onClaimed }) {
  useLocale();
  const [requests, setRequests] = useState(null);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState('');
  const [claimingId, setClaimingId] = useState(null);
  const [claimError, setClaimError] = useState({});

  const load = useCallback(async () => {
    try {
      const result = await api('/employee/open-requests', { token });
      setRequests(result.requests ?? []);
      setOnline(result.online !== false);
      setError('');
    } catch (failure) {
      setError(failure.message || t('openJobs.loadFailed'));
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  async function claim(request) {
    setClaimingId(request.id);
    setClaimError((current) => ({ ...current, [request.id]: '' }));
    try {
      // Favourite bookings that have opened to all drivers are taken
      // by direct acceptance; ordinary jobs still use Claim.
      const action = request.favoriteDispatchState === 'open' ? 'accept' : 'claim';
      await api(`/employee/open-requests/${request.id}/${action}`, { method: 'POST', token, body: '{}' });
      await load();
      onClaimed?.();
    } catch (failure) {
      setClaimError((current) => ({ ...current, [request.id]: failure.message }));
      await load();
    } finally {
      setClaimingId(null);
    }
  }

  return (
    <section className="dash-section customer-subpage employee-panel employee-subpage" aria-busy={!requests && !error}>
      <div className="admin-panel__head">
        <div>
          <h2>{t('nav.openJobs')}</h2>
          <p>{t('openJobs.subtitle')}</p>
        </div>
        <button type="button" className="btn btn--ghost btn--small" onClick={load}>{t('earnings.refresh')}</button>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      {!requests && !error && <p className="loading-note" role="status">{t('openJobs.loading')}</p>}

      {requests && !online && (
        <EmptyState
          title={t('openJobs.youAreOffline')}
          guidance={t('openJobs.offlineText')}
          actionLabel={t('openJobs.goToAvailability')}
          actionTo="/dashboard/employee/availability"
        />
      )}
      {requests && online && requests.length === 0 && (
        <EmptyState
          title={t('openJobs.noneNow')}
          guidance={t('openJobs.noneText')}
          actionLabel={t('openJobs.checkAvailability')}
          actionTo="/dashboard/employee/availability"
        />
      )}

      {requests && online && requests.length > 0 && (
        <ul className="request-list">
          {requests.map((request) => (
            <li key={request.id} className="request job" id={`open-${request.id}`} tabIndex={-1}>
              <div className="request__head">
                <div>
                  <strong>{request.serviceName}</strong>
                  <span className="muted"> · {request.reference}</span>
                </div>
                <span className="badge badge--new">{t('openJobs.openWord')}</span>
              </div>
              <TripSummary request={request} />
              <dl className="jobfacts">
                <div>
                  <dt>{t('review.area')}</dt>
                  <dd>{request.area?.name || request.areaName || t('job.notSpecified')}</dd>
                </div>
                <div>
                  <dt>{t('job.price')}</dt>
                  <dd>{formatRate(request.priceAmount)}</dd>
                </div>
              </dl>
              <details className="dashboard-details">
                <summary>{t('job.jobDetails')}</summary>
                <AnswerList request={request} />
              </details>
              {request.favoriteDispatchState === 'open' && (
                <p className="hint">{t('openJobs.favouriteFirst')}</p>
              )}
              {claimError[request.id] && <p className="alert" role="alert">{claimError[request.id]}</p>}
              <div className="jobactions">
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={claimingId === request.id}
                  onClick={() => claim(request)}
                >
                  {request.favoriteDispatchState === 'open'
                    ? (claimingId === request.id ? t('openJobs.accepting') : t('openJobs.acceptJob'))
                    : (claimingId === request.id ? t('openJobs.claiming') : t('openJobs.claimJob'))}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
