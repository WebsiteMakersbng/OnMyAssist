export default function EmployeeAvailability({
  services,
  loading,
  loadError,
  error,
  savingId,
  onToggle,
  onRetry
}) {
  return (
    <section className="dash-section customer-subpage employee-panel" id="availability" tabIndex={-1} aria-labelledby="availability-heading">
      <div className="admin-panel__head">
        <div>
          <h2 id="availability-heading">Services you can take</h2>
          <p>Go online for the services you are ready to take.</p>
        </div>
      </div>

      {(loadError || error) && <p className="alert" role="alert">{loadError || error}</p>}
      {loadError && (
        <button type="button" className="btn btn--ghost btn--small" onClick={onRetry}>
          Try again
        </button>
      )}
      {loading && <p className="loading-note" role="status">Loading your services…</p>}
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
                  onClick={() => onToggle(service.id, !service.isOnline)}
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
