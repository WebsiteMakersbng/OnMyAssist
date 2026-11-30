import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../api.js';
import { ArrowRight } from '../components/Icons.jsx';
import AnswerList from './AnswerList.jsx';

const STATUS_LABELS = {
  new: 'Received',
  assigned: 'Finding a professional',
  accepted: 'Confirmed',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

const STATUS_MODIFIERS = {
  accepted: 'confirmed',
  in_progress: 'confirmed',
  completed: 'completed',
  cancelled: 'cancelled'
};

export default function CustomerDashboard({ token }) {
  // Set by the booking page when it sends the customer here.
  const submitted = useLocation().state?.submitted;
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = () =>
      api('/customer/requests', { token })
        .then((data) => {
          if (!active) return;
          setRequests(data.requests);
          setError('');
        })
        .catch((loadError) => active && setError(loadError.message));

    load();
    const timer = window.setInterval(load, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token]);

  return (
    <section className="dash-section">
      {submitted && (
        <div className="success" role="status">
          <h2>Request sent.</h2>
          <p>
            A coordinator will confirm your {submitted.serviceName.toLowerCase()} booking. Quote the
            reference if you call the office.
          </p>
          <span className="success__ref">Reference {submitted.reference}</span>
        </div>
      )}

      <div className="dash-section__head">
        <h2>Your requests</h2>
        <Link to="/book" className="btn">
          Book a service
          <ArrowRight />
        </Link>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      {!requests && !error && <p className="loading-note">Loading your requests…</p>}
      {requests?.length === 0 && (
        <p className="loading-note">You have not sent a request yet.</p>
      )}

      {requests?.length > 0 && (
        <ul className="request-list">
          {requests.map((request) => (
            <li key={request.id} className="request">
              <div className="request__head">
                <div>
                  <strong>{request.serviceName}</strong>
                  <span className="muted">
                    {' '}· {request.reference} · {new Date(request.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
                <span className={`badge${STATUS_MODIFIERS[request.status] ? ` badge--${STATUS_MODIFIERS[request.status]}` : ''}`}>
                  {STATUS_LABELS[request.status] || request.status}
                </span>
              </div>
              <p className="muted request__meta">
                {formatRate(request.priceAmount)} · {formatDuration(request.durationMinutes)}
                {request.area && <> · {request.area.name}</>}
              </p>
              {request.employee && (
                <p className="request__meta">
                  Your professional: <strong>{request.employee.displayName}</strong>
                  {request.employee.phone && (
                    <>
                      {' · '}
                      <a className="text-link" href={`tel:${request.employee.phone}`}>
                        {request.employee.phone}
                      </a>
                    </>
                  )}
                </p>
              )}
              <AnswerList answers={request.answers} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
