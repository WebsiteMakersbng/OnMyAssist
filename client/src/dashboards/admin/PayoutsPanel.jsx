import { useEffect, useState } from 'react';
import { api, formatRate } from '../../api.js';

export default function PayoutsPanel({ token }) {
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [revision, setRevision] = useState(0);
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

  async function record(event, id) {
    event.preventDefault();
    const amount = new FormData(event.currentTarget).get('amount');
    setSaving(id);
    setError('');
    try {
      await api(`/admin/payouts/${id}`, { token, method: 'POST', body: JSON.stringify({ amount }) });
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(null);
    }
  }

  return <section className="admin-panel">
    <div className="admin-panel__head">
      <div><h2>Completed jobs</h2><p>Record each employee’s payment after you pay them.</p></div>
      <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevision((current) => current + 1)}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!jobs && !error && <p>Loading completed jobs…</p>}
    {jobs?.length === 0 && <p>No completed employee jobs yet.</p>}
    {jobs?.map((job) => <article key={job.id} className="customer-booking">
      <h3>{job.serviceName} · #{job.id}</h3>
      <p>{job.employeeName} · Booking total {formatRate(job.bookingTotal)}</p>
      {job.amount ? <strong>Paid {formatRate(job.amount)} · {new Date(job.paidAt).toLocaleDateString('en-IN')}</strong> :
        <form className="area-add" onSubmit={(event) => record(event, job.id)}>
          <label className="field">Amount paid (₹) <input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required /></label>
          <button className="btn btn--small" disabled={saving !== null}>Record payment</button>
        </form>}
    </article>)}
  </section>;
}
