import { useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';

export default function PayoutsPanel({ token }) {
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    api('/admin/payouts', { token }).then(({ payouts }) => {
      if (active) {
        setJobs(payouts);
        setError('');
      }
    }).catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [token, revision]);

  async function record(event, job) {
    event.preventDefault();
    const amount = new FormData(event.currentTarget).get('amount');
    setSaving(job.id);
    setError('');
    setMessage('');
    try {
      await api(`/admin/payouts/${job.id}`, { token, method: 'POST', body: JSON.stringify({ amount }) });
      setJobs((current) => current.map((entry) => entry.id === job.id
        ? { ...entry, amount, paidAt: new Date().toISOString() }
        : entry));
      setMessage(`Payment recorded for ${job.reference ?? job.serviceName}.`);
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(null);
    }
  }

  const visible = jobs?.filter((job) => filter === 'all' || (job.amount != null) === (filter === 'paid'));

  return <section className="admin-panel">
    <div className="admin-panel__head">
      <div><h2>Completed jobs</h2><p>Record each employee’s payment after you pay them.</p></div>
      <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevision((current) => current + 1)}>Refresh</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    <p role="status">{message}</p>
    {!jobs && !error && <p className="loading-note" role="status">Loading completed jobs…</p>}
    {jobs && <div className="filter-chips" aria-label="Filter payouts" role="group">
      {Object.entries({ all: 'All jobs', unpaid: 'To pay', paid: 'Paid' }).map(([value, label]) => (
        <button key={value} type="button" className="chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label}
        </button>
      ))}
    </div>}
    {visible?.length === 0 && <p className="dashboard-empty">{jobs.length ? 'No payouts in this view.' : 'No completed employee jobs yet.'}</p>}
    <div className="customer-bookings">
      {visible?.map((job) => <article key={job.id} className="customer-booking">
        <div className="admin-panel__head">
          <div>
            <h3>{job.serviceName}</h3>
            <p>{job.reference || `#${job.id}`}{job.customerName && ` · ${job.customerName}`}</p>
          </div>
          <span className="admin-status" data-status={job.amount != null ? 'completed' : 'assigned'}>{job.amount != null ? 'Paid' : 'To pay'}</span>
        </div>
        <p>{job.employeeName} · Booking total {formatRate(job.bookingTotal)}</p>
        {job.amount != null ? <p className="muted">Paid {formatRate(job.amount)} · {new Date(job.paidAt).toLocaleDateString('en-IN')}</p> :
          <form className="area-add" onSubmit={(event) => record(event, job)}>
            <div className="field area-add__field">
              <label htmlFor={`payout-${job.id}`}>Amount paid (₹)</label>
              <input id={`payout-${job.id}`} name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required />
            </div>
            <button type="submit" className="btn btn--small" disabled={saving !== null}>
              {saving === job.id ? 'Recording…' : 'Record payment'}
            </button>
          </form>}
      </article>)}
    </div>
  </section>;
}
