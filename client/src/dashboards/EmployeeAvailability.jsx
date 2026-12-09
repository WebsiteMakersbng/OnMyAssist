import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function EmployeeAvailability({ token }) {
  const [services, setServices] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (savingId !== null) return;
    let controller;

    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      api('/employee/availability', { token, signal })
        .then((result) => {
          if (signal.aborted) return;
          setServices(result.services);
          setLoadError('');
        })
        .catch((failure) => {
          if (!signal.aborted) setLoadError(failure.message);
        });
    }

    load();
    const timer = window.setInterval(load, 10000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [token, reload, savingId]);

  async function changeAvailability(serviceId, isOnline) {
    setSavingId(serviceId);
    setError('');
    try {
      const result = await api('/employee/availability', {
        method: 'PUT',
        token,
        body: JSON.stringify({ serviceId, isOnline })
      });
      setServices(result.services);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="admin-panel employee-panel" id="availability" tabIndex={-1} aria-labelledby="availability-heading">
      <div className="admin-panel__head">
        <div>
          <h2 id="availability-heading">Availability</h2>
          <p>Go online for the services you’re ready to take.</p>
        </div>
      </div>

      {(loadError || error) && <p className="alert" role="alert">{loadError || error}</p>}
      {loadError && (
        <button type="button" className="btn btn--ghost btn--small" onClick={() => setReload((current) => current + 1)}>
          Try again
        </button>
      )}
      {!services && !loadError && <p className="loading-note" role="status">Loading your services…</p>}
      {services?.length === 0 && <p className="muted">An administrator can add services to your account.</p>}

      {services?.length > 0 && (
        <ul className="availability-list">
          {services.map((service) => (
            <li key={service.id} className="availability-row">
              <strong>{service.name}</strong>
              <span className={`badge badge--${service.isActive && service.isOnline ? 'confirmed' : 'inactive'}`} role="status">
                {!service.isActive ? 'Inactive' : service.isOnline ? 'Online' : 'Offline'}
              </span>
              {service.isActive && (
                <button
                  type="button"
                  className={`btn btn--small${service.isOnline ? ' btn--ghost' : ''}`}
                  aria-label={`Go ${service.isOnline ? 'offline' : 'online'} for ${service.name}`}
                  disabled={savingId != null}
                  onClick={() => changeAvailability(service.id, !service.isOnline)}
                >
                  {savingId === service.id ? 'Saving…' : service.isOnline ? 'Go offline' : 'Go online'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
