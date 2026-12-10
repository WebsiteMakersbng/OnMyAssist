import { useEffect, useState } from 'react';
import { api } from '../../api.js';

function AreaSelect({ id, value, areas, onChange }) {
  return (
    <div className="field">
      <label htmlFor={id}>Area</label>
      <select id={id} value={value} onChange={onChange}>
        <option value="">No area</option>
        {areas.map((area) => (
          <option key={area.id} value={area.id}>
            {area.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function ServiceSelect({ id, services, value, onChange, error, currentService }) {
  const showCurrent = currentService && !services.some((service) => service.id === currentService.id);
  return (
    <div className="field" data-invalid={Boolean(error)}>
      <label htmlFor={id}>Service</label>
      <select id={id} value={value} onChange={onChange} required
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
        <option value="">{services.length || showCurrent ? 'Choose a service' : 'No services available'}</option>
        {showCurrent && <option value={currentService.id}>{currentService.name} (current)</option>}
        {services.map((service) => (
          <option key={service.id} value={service.id}>
            {service.name}{!service.isActive && ' (inactive)'}
          </option>
        ))}
      </select>
      {error && <p className="field__error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}

function AddEmployeeForm({ areas, services, token, onAdded, onCancel }) {
  const blank = { displayName: '', username: '', password: '', phone: '', areaId: '', serviceId: '' };
  const [draft, setDraft] = useState(blank);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const invalid = (key) => (errors[key] ? 'true' : 'false');

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const { displayName, username, password, serviceId } = draft;
      const payload = { displayName, username, password, serviceIds: serviceId ? [Number(serviceId)] : [] };
      if (draft.phone) payload.phone = draft.phone;
      if (draft.areaId) payload.areaId = Number(draft.areaId);
      const data = await api('/admin/employees', { method: 'POST', token, body: JSON.stringify(payload) });
      onAdded(data.employee);
      setDraft(blank);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? 'Check the highlighted fields.' : saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor" onSubmit={handleSubmit} noValidate>
      <h3>Add employee</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="form__row">
        <div className="field" data-invalid={invalid('displayName')}>
          <label htmlFor="emp-name">Full name</label>
          <input id="emp-name" value={draft.displayName} onChange={set('displayName')} required />
          {errors.displayName && <p className="field__error">{errors.displayName}</p>}
        </div>
        <div className="field" data-invalid={invalid('username')}>
          <label htmlFor="emp-username">Username</label>
          <input id="emp-username" autoComplete="off" value={draft.username} onChange={set('username')} required />
          {errors.username && <p className="field__error">{errors.username}</p>}
        </div>
      </div>
      <div className="form__row">
        <div className="field" data-invalid={invalid('password')}>
          <label htmlFor="emp-password">Password</label>
          <input id="emp-password" type="password" autoComplete="new-password" value={draft.password} onChange={set('password')} required />
          {errors.password && <p className="field__error">{errors.password}</p>}
        </div>
        <div className="field" data-invalid={invalid('phone')}>
          <label htmlFor="emp-phone">
            Phone <span className="hint">(optional)</span>
          </label>
          <input id="emp-phone" value={draft.phone} onChange={set('phone')} />
          {errors.phone && <p className="field__error">{errors.phone}</p>}
        </div>
      </div>
      <AreaSelect id="emp-area" value={draft.areaId} areas={areas} onChange={set('areaId')} />
      <ServiceSelect
        id="emp-service"
        services={services}
        value={draft.serviceId}
        onChange={set('serviceId')}
        error={errors.serviceIds}
      />
      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Saving…' : 'Create employee'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditEmployeeForm({ employee, areas, services, token, onSaved, onCancel }) {
  const currentService = employee.services?.length === 1 ? employee.services[0] : null;
  const [draft, setDraft] = useState({
    displayName: employee.displayName,
    phone: employee.phone || '',
    areaId: employee.area ? String(employee.area.id) : '',
    serviceId: currentService ? String(currentService.id) : '',
    isActive: employee.isActive,
    password: ''
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const invalid = (key) => (errors[key] ? 'true' : 'false');

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const payload = {
        displayName: draft.displayName,
        phone: draft.phone,
        areaId: draft.areaId ? Number(draft.areaId) : null,
        serviceIds: draft.serviceId ? [Number(draft.serviceId)] : [],
        isActive: draft.isActive
      };
      if (draft.password) payload.password = draft.password;
      const data = await api(`/admin/employees/${employee.id}`, {
        method: 'PUT',
        token,
        body: JSON.stringify(payload)
      });
      onSaved(data.employee);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? 'Check the highlighted fields.' : saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor" onSubmit={handleSubmit} noValidate>
      <h3>Edit {employee.displayName}</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="form__row">
        <div className="field" data-invalid={invalid('displayName')}>
          <label htmlFor={`emp-${employee.id}-name`}>Full name</label>
          <input id={`emp-${employee.id}-name`} value={draft.displayName} onChange={set('displayName')} required />
          {errors.displayName && <p className="field__error">{errors.displayName}</p>}
        </div>
        <div className="field" data-invalid={invalid('phone')}>
          <label htmlFor={`emp-${employee.id}-phone`}>Phone</label>
          <input id={`emp-${employee.id}-phone`} value={draft.phone} onChange={set('phone')} />
          {errors.phone && <p className="field__error">{errors.phone}</p>}
        </div>
      </div>
      <AreaSelect id={`emp-${employee.id}-area`} value={draft.areaId} areas={areas} onChange={set('areaId')} />
      <ServiceSelect
        id={`emp-${employee.id}-service`}
        services={services}
        value={draft.serviceId}
        onChange={set('serviceId')}
        currentService={currentService}
        error={errors.serviceIds}
      />
      <div className="field" data-invalid={invalid('password')}>
        <label htmlFor={`emp-${employee.id}-password`}>
          New password <span className="hint">(leave blank to keep current)</span>
        </label>
        <input id={`emp-${employee.id}-password`} type="password" autoComplete="new-password" value={draft.password} onChange={set('password')} />
        {errors.password && <p className="field__error">{errors.password}</p>}
      </div>
      <label className="check">
        <input type="checkbox" checked={draft.isActive} onChange={set('isActive')} />
        Account active
      </label>
      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Manage employees: list with job load, add form, and inline edit.
export default function EmployeesPanel({ token, monitor }) {
  const { employees, employeesLoaded, replaceEmployee } = monitor;
  const [areas, setAreas] = useState([]);
  const [services, setServices] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    Promise.all([api('/admin/areas', options), api('/admin/services', options)])
      .then(([areaData, serviceData]) => {
        if (controller.signal.aborted) return;
        setAreas(areaData.areas);
        setServices(serviceData.services);
      })
      .catch((loadError) => {
        if (!controller.signal.aborted) setError(loadError.message);
      });
    return () => controller.abort();
  }, [token]);

  function handleSaved(employee) {
    replaceEmployee(employee);
    setEditingId(null);
    setAdding(false);
  }

  const isReady = employeesLoaded && services !== null;
  const panelError = error || monitor.error;
  const visible = employees.filter((employee) =>
    (!areaFilter || String(employee.area?.id ?? '') === areaFilter) &&
    [employee.displayName, employee.username, employee.phone].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{adding ? 'New employee' : editingId ? 'Employee details' : 'Employee roster'}</h2>
        {isReady && !adding && !editingId && (
          <button type="button" className="btn btn--small" onClick={() => setAdding(true)}>
            Add employee
          </button>
        )}
      </div>

      {panelError && (
        <p className="alert" role="alert">
          {panelError}
        </p>
      )}

      {adding && <AddEmployeeForm areas={areas} services={services} token={token} onAdded={handleSaved} onCancel={() => setAdding(false)} />}
      {editingId && employeesLoaded && (
        <EditEmployeeForm
          key={editingId}
          employee={employees.find((item) => item.id === editingId)}
          areas={areas}
          services={services}
          token={token}
          onSaved={handleSaved}
          onCancel={() => setEditingId(null)}
        />
      )}

      {!isReady && !panelError && <p className="loading-note">Loading employees…</p>}

      {employeesLoaded && employees.length > 0 && !adding && !editingId && (
        <div className="dispatch-tools roster-tools">
          <label>Search employees
            <input type="search" placeholder="Name, username or phone" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <label>Service area
            <select value={areaFilter} onChange={(event) => setAreaFilter(event.target.value)}>
              <option value="">All areas</option>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {employeesLoaded && !adding && !editingId && (
        visible.length ? <ul className="emp-list">
          {visible.map((employee) => (
            <li key={employee.id} className="emp-row">
              <div className="emp-row__top">
                <strong>{employee.displayName}</strong>
                <span className={`badge ${employee.isActive ? 'badge--confirmed' : 'badge--inactive'}`}>
                  {employee.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
              <p className="muted emp-row__meta">
                @{employee.username} · {employee.area ? employee.area.name : 'No area'}
                {employee.phone ? ` · ${employee.phone}` : ''} · {employee.pendingJobs} pending ·{' '}
                {employee.activeJobs} active
              </p>
              <p className="muted emp-row__meta">
                {employee.services?.length
                  ? employee.services.map((service) => `${service.name} (${!service.isActive ? 'inactive' : employee.isActive && service.isOnline ? 'online' : 'offline'})`).join(' · ')
                  : 'No eligible services'}
              </p>
              <div className="emp-row__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => setEditingId(employee.id)}
                  disabled={!isReady}
                >
                  Edit
                </button>
              </div>
            </li>
          ))}
        </ul> : <p className="dashboard-empty">{employees.length ? 'No employees match these filters.' : 'No employees yet.'}</p>
      )}
    </section>
  );
}
