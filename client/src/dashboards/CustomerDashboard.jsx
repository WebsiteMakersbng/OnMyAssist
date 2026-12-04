import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../api.js';
import { ArrowRight, Briefcase, Calendar, Check, Clock, Inbox, Phone, Pin } from '../components/Icons.jsx';
import AnswerList from './AnswerList.jsx';
import DashboardLayout from './DashboardLayout.jsx';
import DashboardMetric from './DashboardMetric.jsx';

const STATUS_LABELS = {
  new: 'Received',
  assigned: 'Finding a professional',
  accepted: 'Confirmed',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

const DATE = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata'
});

function isFinished(request) {
  return request.status === 'completed' || request.status === 'cancelled';
}

function BookingList({ id, title, description, requests, empty, action }) {
  return (
    <section className="admin-panel" id={id}>
      <div className="admin-panel__head">
        <div><h2>{title}</h2><p>{description}</p></div>
        {action}
      </div>
      {requests.length === 0 ? <p className="muted">{empty}</p> : (
        <ul className="customer-bookings">
          {requests.map((request) => (
            <li key={request.id} className="customer-booking">
              <div className="customer-booking__head">
                <span className="admin-recent__icon"><Briefcase size={18} /></span>
                <div>
                  <h3>{request.serviceName}</h3>
                  <p>{request.reference} · {DATE.format(new Date(request.createdAt))}</p>
                </div>
                <span className="admin-status" data-status={request.status}>
                  {STATUS_LABELS[request.status] || request.status}
                </span>
              </div>
              <div className="customer-booking__facts">
                <span>{request.driverBookingSnapshot?.pricing && 'Hourly subtotal '}{formatRate(request.priceAmount)}</span>
                <span><Clock size={15} /> {formatDuration(request.durationMinutes)}</span>
                {request.area && <span><Pin size={15} /> {request.area.name}</span>}
              </div>
              {request.employee && (
                <div className="customer-booking__professional">
                  <div><small>Your professional</small><strong>{request.employee.displayName}</strong></div>
                  {request.employee.phone && (
                    <a className="admin-panel__link" href={`tel:${request.employee.phone}`}>
                      <Phone size={14} /> Call
                    </a>
                  )}
                </div>
              )}
              <details className="dashboard-details">
                <summary>Booking details</summary>
                <AnswerList request={request} />
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function CustomerDashboard({ token, user, onSignOut }) {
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

  const current = requests?.filter((request) => !isFinished(request));
  const history = requests?.filter(isFinished);
  const confirmed = current?.filter((request) => ['accepted', 'in_progress'].includes(request.status)).length;
  const completed = history?.filter((request) => request.status === 'completed').length;

  return (
    <DashboardLayout
      user={user}
      workspace="Bookings"
      roleLabel="Customer"
      title="Your bookings"
      intro="Track your requests and see who’s coming."
      onSignOut={onSignOut}
      navigation={
        <>
          <Link to="#booking-summary"><Calendar size={18} /> Overview</Link>
          <Link to="#current-bookings"><Inbox size={18} /> Current bookings</Link>
          <Link to="#booking-history"><Check size={18} /> Booking history</Link>
          <Link to="/book"><Briefcase size={18} /> Book a service</Link>
        </>
      }
    >
      <div className="admin-overview">
        {submitted && (
          <div className="success" role="status">
            <h2>Request sent</h2>
            <p>A coordinator will confirm your {submitted.serviceName.toLowerCase()} booking.</p>
            <span className="success__ref">Reference {submitted.reference}</span>
          </div>
        )}

        {error && <p className="alert" role="alert">{error}</p>}
        <section id="booking-summary" className="admin-metrics" aria-label="Booking summary" aria-busy={!requests && !error}>
          <DashboardMetric icon={Inbox} label="Total requests" value={requests?.length} detail="Across all statuses" />
          <DashboardMetric to="#current-bookings" icon={Clock} label="Awaiting confirmation"
            value={current ? current.length - confirmed : null} detail="With our coordination team" tone="gold" />
          <DashboardMetric to="#current-bookings" icon={Calendar} label="Confirmed or in progress"
            value={confirmed} detail="A professional has accepted" />
          <DashboardMetric to="#booking-history" icon={Check} label="Completed" value={completed}
            detail={history ? `${history.length - completed} cancelled` : 'Booking history'} tone="navy" />
        </section>

        {!requests && <p className="admin-panel muted">{error ? 'Booking data unavailable.' : 'Loading your bookings…'}</p>}
        {requests && (
          <div className="customer-booking-groups">
            <BookingList id="current-bookings" title="Current bookings" description="Requests awaiting confirmation or underway"
              requests={current} empty="You have no current bookings."
              action={<Link to="/book" className="admin-panel__link">Book a service <ArrowRight size={15} /></Link>} />
            <BookingList id="booking-history" title="Booking history" description="Completed and cancelled requests"
              requests={history} empty="You have no past bookings." />
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
