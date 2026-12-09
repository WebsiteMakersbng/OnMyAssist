import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';

// Manage service areas: list with employee counts, add, delete.
export default function AreasPanel({ token }) {
  const [areas, setAreas] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api('/admin/areas', { token })
      .then((data) => setAreas(data.areas))
      .catch((loadError) => setError(loadError.message));
  }, [token]);

  useEffect(load, [load]);

  async function addArea(event) {
    event.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError('');
    try {
      const data = await api('/admin/areas', { method: 'POST', token, body: JSON.stringify({ name: name.trim() }) });
      setAreas((current) => [...current, data.area]);
      setName('');
    } catch (addError) {
      setError(addError.details?.name || addError.message);
    } finally {
      setSaving(false);
    }
  }

  async function removeArea(area) {
    if (!window.confirm(`Delete "${area.name}"? Employees and requests in it will lose their area.`)) return;
    setError('');
    try {
      await api(`/admin/areas/${area.id}`, { method: 'DELETE', token });
      setAreas((current) => current.filter((item) => item.id !== area.id));
    } catch (deleteError) {
      setError(deleteError.message);
    }
  }

  return (
    <section className="dash-section">
      <h2>Coverage areas</h2>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      {!areas && !error && <p className="loading-note">Loading areas…</p>}

      {areas && (
        <>
          <ul className="area-list">
            {areas.map((area) => (
              <li key={area.id} className="area-row">
                <span>
                  {area.name}{' '}
                  <span className="muted">
                    · {area.employeeCount} employee{area.employeeCount === 1 ? '' : 's'}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--small btn--danger"
                  onClick={() => removeArea(area)}
                >
                  Delete
                </button>
              </li>
            ))}
            {areas.length === 0 && <p className="muted">No areas yet.</p>}
          </ul>
          <form className="area-add" onSubmit={addArea}>
            <div className="field area-add__field">
              <label htmlFor="area-name">New area</label>
              <input
                id="area-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Kondapur"
              />
            </div>
            <button type="submit" className="btn" disabled={saving || !name.trim()}>
              {saving ? 'Adding…' : 'Add area'}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
