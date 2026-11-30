import { useCallback, useEffect, useState } from 'react';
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

function AddEmployeeForm({ areas, token, onAdded }) {
  const blank = { displayName: '', username: '', password: '', phone: '', areaId: '' };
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
      const payload = { displayName: draft.displayName, username: draft.username, password: draft.password };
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
          <input id="emp-username" value={draft.username} onChange={set('username')} required />
          {errors.username && <p className="field__error">{errors.username}</p>}
        </div>
      </div>
      <div className="form__row">
        <div className="field" data-invalid={invalid('password')}>
          <label htmlFor="emp-password">Password</label>
          <input id="emp-password" type="password" value={draft.password} onChange={set('password')} required />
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
      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Saving…' : 'Create employee'}
        </button>
      </div>
    </form>
  );
}

function EditEmployeeForm({ employee, areas, token, onSaved, onCancel }) {
  const [draft, setDraft] = useState({
    displayName: employee.displayName,
    phone: employee.phone || '',
    areaId: employee.area ? String(employee.area.id) : '',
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
      <div className="field" data-invalid={invalid('password')}>
        <label htmlFor={`emp-${employee.id}-password`}>
          New password <span className="hint">(leave blank to keep current)</span>
        </label>
        <input id={`emp-${employee.id}-password`} type="password" value={draft.password} onChange={set('password')} />
        {errors.password && <p className="field__error">{errors.password}</p>}
      </div>
      <label className="check">
        <input type="checkbox" checked={draft.isActive} onChange={set('isActive')} />
        Active (can be assigned new jobs)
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
export default function EmployeesPanel({ token }) {
  const [employees, setEmployees] = useState(null);
  const [areas, setAreas] = useState([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const load = useCallback(() => {
    Promise.all([api('/admin/employees', { token }), api('/admin/areas', { token })])
      .then(([employeeData, areaData]) => {
        setEmployees(employeeData.employees);
        setAreas(areaData.areas);
      })
      .catch((loadError) => setError(loadError.message));
  }, [token]);

  useEffect(load, [load]);

  function upsert(employee) {
    setEmployees((current) =>
      current.some((item) => item.id === employee.id)
        ? current.map((item) => (item.id === employee.id ? employee : item))
        : [...current, employee]
    );
    setEditingId(null);
    setAdding(false);
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>Employees</h2>
        {!adding && !editingId && (
          <button type="button" className="btn btn--small" onClick={() => setAdding(true)}>
            Add employee
          </button>
        )}
      </div>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      {adding && <AddEmployeeForm areas={areas} token={token} onAdded={upsert} />}
      {editingId && employees && (
        <EditEmployeeForm
          key={editingId}
          employee={employees.find((item) => item.id === editingId)}
          areas={areas}
          token={token}
          onSaved={upsert}
          onCancel={() => setEditingId(null)}
        />
      )}

      {!employees && !error && <p className="loading-note">Loading employees…</p>}

      {employees && !adding && !editingId && (
        <ul className="emp-list">
          {employees.map((employee) => (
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
              <div className="emp-row__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => setEditingId(employee.id)}
                >
                  Edit
                </button>
              </div>
            </li>
          ))}
          {employees.length === 0 && <p className="muted">No employees yet.</p>}
        </ul>
      )}
    </section>
  );
}
