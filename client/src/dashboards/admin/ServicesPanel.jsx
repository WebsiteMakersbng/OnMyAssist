import VehicleOptionsEditor from './VehicleOptionsEditor.jsx';
import { useCallback, useEffect, useState } from 'react';
import { FIELD_TYPES, api, formatDuration, formatQuantity, formatRate } from '../../api.js';
import DriverBookingEditor, { bookingSettingsPayload } from './DriverBookingEditor.jsx';


const IMAGES = [
  { url: '/images/service-driver.jpg', label: 'Driver' },
  { url: '/images/service-bodyguard.jpg', label: 'Protection' },
  { url: '/images/service-homehelp.jpg', label: 'Home help' },
  { url: '/images/hero-driver.jpg', label: 'Car interior' },
  { url: '/images/about-office.jpg', label: 'Office' },
  { url: '/images/service-rental.jpg', label: 'Bikes and scooters' },
  { url: '/images/service-carwash.jpg', label: 'Car wash' }
];

let draftId = 0;
const nextDraftId = () => `f${++draftId}`;

function toDraft(service) {
  return {
    id: service.id,
    name: service.name,
    category: service.category,
    tagline: service.tagline,
    description: service.description,
    rateAmount: String(service.rateAmount),
    rateUnit: service.driverBookingSettings ? 'hour' : service.rateUnit,
    minimumUnits: service.bookingQuantity?.min ?? 1,
    hours: Math.floor(service.durationMinutes / 60),
    minutes: service.durationMinutes % 60,
    paymentTiming: service.paymentTiming,
    imageUrl: service.imageUrl,
    includesText: service.includes.join('\n'),
    isActive: service.isActive,
    driverBookingSettings: service.driverBookingSettings,
    driverServiceRevision: service.driverServiceRevision,
    fields: service.formFields.map((field) => ({
      draftId: nextDraftId(),
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      optionsText: (field.options || []).join(', ')
    }))
  };
}

function toPayload(draft) {
  return {
    name: draft.name,
    category: draft.category,
    tagline: draft.tagline,
    description: draft.description,
    rateAmount: draft.rateAmount,
    rateUnit: draft.rateUnit,
    durationMinutes: draft.rateUnit === 'session'
      ? Number(draft.hours) * 60 + Number(draft.minutes)
      : Number(draft.minimumUnits) * (draft.rateUnit === 'day' ? 1440 : 60),
    paymentTiming: draft.paymentTiming,
    imageUrl: draft.imageUrl,
    includes: draft.includesText.split('\n'),
    isActive: draft.isActive,
    driverBookingSettings: bookingSettingsPayload(draft.driverBookingSettings),
    driverServiceRevision: draft.driverServiceRevision,
    formFields: draft.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      options: field.type === 'select' ? field.optionsText.split(',') : undefined
    }))
  };
}

function FieldBuilder({ fields, onChange }) {
  const update = (index, patch) =>
    onChange(fields.map((field, at) => (at === index ? { ...field, ...patch } : field)));
  const move = (index, step) => {
    const target = index + step;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <fieldset className="builder">
      <legend>Fields the customer fills in</legend>
      {fields.length === 0 && (
        <p className="muted">No fields yet. The customer will only confirm the booking.</p>
      )}
      {fields.map((field, index) => (
        <div className="builder__row" key={field.draftId}>
          <div className="field">
            <label htmlFor={`${field.draftId}-label`}>Label</label>
            <input
              id={`${field.draftId}-label`}
              value={field.label}
              onChange={(event) => update(index, { label: event.target.value })}
              placeholder="e.g. Pickup address"
            />
          </div>
          <div className="field">
            <label htmlFor={`${field.draftId}-type`}>Type</label>
            <select
              id={`${field.draftId}-type`}
              value={field.type}
              onChange={(event) => update(index, { type: event.target.value })}
            >
              {FIELD_TYPES.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>
          {field.type === 'select' && (
            <div className="field builder__options">
              <label htmlFor={`${field.draftId}-options`}>
                Options <span className="hint">(comma separated)</span>
              </label>
              <input
                id={`${field.draftId}-options`}
                value={field.optionsText}
                onChange={(event) => update(index, { optionsText: event.target.value })}
                placeholder="Manual, Automatic"
              />
            </div>
          )}
          <div className="builder__controls">
            <label className="check">
              <input
                type="checkbox"
                checked={field.required}
                onChange={(event) => update(index, { required: event.target.checked })}
              />
              Required
            </label>
            <button type="button" className="icon-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${field.label || 'field'} up`}>
              ↑
            </button>
            <button type="button" className="icon-btn" onClick={() => move(index, 1)} disabled={index === fields.length - 1} aria-label={`Move ${field.label || 'field'} down`}>
              ↓
            </button>
            <button type="button" className="icon-btn icon-btn--danger" onClick={() => onChange(fields.filter((_, at) => at !== index))} aria-label={`Remove ${field.label || 'field'}`}>
              ✕
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="btn btn--ghost btn--small"
        onClick={() =>
          onChange([
            ...fields,
            { draftId: nextDraftId(), label: '', type: 'text', required: false, optionsText: '' }
          ])
        }
      >
        Add field
      </button>
    </fieldset>
  );
}

function ServiceEditor({ initial, savedDraft, onDraft, token, onSaved, onCancel, onReload }) {
  const [draft, setDraft] = useState(savedDraft || initial);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [baseline, setBaseline] = useState(initial);
  const [previousEdit, setPreviousEdit] = useState(null);

  const set = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const invalid = (key) => (errors[key] ? 'true' : 'false');
  const driverAssist = Boolean(draft.driverBookingSettings);
  const fixed = draft.rateUnit === 'session';

  // Report every change, so the form survives a visit to another dashboard page.
  useEffect(() => onDraft(draft), [draft, onDraft]);

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const payload = toPayload(draft);
      const result = await api(`/admin/services/${draft.id}`, { method: 'PUT', token, body: JSON.stringify(payload) });
      onSaved(result.service);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? 'Check the highlighted fields.' : saveError.message);
      setConflict(saveError.code === 'driver_service_conflict');
      setSaving(false);
    }
  }

  async function reloadSaved() {
    setSaving(true);
    try {
      const saved = await onReload(draft.id);
      setPreviousEdit({ draft, baseline });
      setBaseline(saved);
      setDraft(saved);
      setError('');
      setErrors({});
      setConflict(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  function reapplyEdit() {
    const { draft: edited, baseline: original } = previousEdit;
    const changed = (before, after) => JSON.stringify(before) !== JSON.stringify(after);
    const patch = Object.fromEntries(Object.entries(edited).filter(([key, value]) =>
      !['driverBookingSettings', 'driverServiceRevision'].includes(key) && changed(original[key], value)));
    const settings = { ...draft.driverBookingSettings };
    for (const [key, value] of Object.entries(edited.driverBookingSettings)) {
      if (key !== 'revision' && key !== 'vehicleOptions' && changed(original.driverBookingSettings[key], value)) settings[key] = value;
    }
    const vehicleOptions = { ...settings.vehicleOptions };
    for (const [group, choices] of Object.entries(edited.driverBookingSettings.vehicleOptions)) {
      if (!changed(original.driverBookingSettings.vehicleOptions[group], choices)) continue;
      const saved = new Map(vehicleOptions[group].map((choice) => [choice.id, choice]));
      vehicleOptions[group] = choices.map((choice) => ({
        ...choice, imageUrl: saved.get(choice.id)?.imageUrl ?? null
      }));
    }
    setDraft({ ...draft, ...patch, driverBookingSettings: { ...settings, vehicleOptions } });
    setPreviousEdit(null);
  }

  return (
    <form className="editor service-editor" onSubmit={handleSubmit} noValidate>
      <h3>Edit {initial.name}</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {conflict && (
        <div className="field">
          <p className="muted">Reload to see the latest saved service. Your previous draft and crops will still be available.</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={reloadSaved} disabled={saving}>
            Reload saved service
          </button>
        </div>
      )}

      {previousEdit && !conflict && (
        <div className="field">
          <p className="muted">Review the saved values before restoring your edits. Restoring an edited list replaces that list in this form.</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={reapplyEdit} disabled={saving}>
            Restore my edits
          </button>
        </div>
      )}

      <div className="form__row">
        <div className="field" data-invalid={invalid('name')}>
          <label htmlFor="svc-name">Service name</label>
          <input id="svc-name" value={draft.name} onChange={set('name')} required />
          {errors.name && <p className="field__error">{errors.name}</p>}
        </div>
        <div className="field" data-invalid={invalid('category')}>
          <label htmlFor="svc-category">Category</label>
          <input id="svc-category" value={draft.category} onChange={set('category')} placeholder="Drivers, Household…" />
          {errors.category && <p className="field__error">{errors.category}</p>}
        </div>
      </div>

      <div className="field" data-invalid={invalid('tagline')}>
        <label htmlFor="svc-tagline">
          One-line summary <span className="hint">(optional)</span>
        </label>
        <input id="svc-tagline" value={draft.tagline} onChange={set('tagline')} />
        {errors.tagline && <p className="field__error">{errors.tagline}</p>}
      </div>

      <div className="field" data-invalid={invalid('description')}>
        <label htmlFor="svc-description">Description</label>
        <textarea id="svc-description" value={draft.description} onChange={set('description')} required />
        {errors.description && <p className="field__error">{errors.description}</p>}
      </div>

      <div className="form__row form__row--3">
        <div className="field" data-invalid={invalid('rateAmount')}>
          <label htmlFor="svc-price">{driverAssist ? 'Hourly rate (₹)' : 'Rate (₹)'}</label>
          <input id="svc-price" type="number" min="0" step="1" inputMode="numeric" value={draft.rateAmount} onChange={set('rateAmount')} required />
          {errors.rateAmount && <p className="field__error">{errors.rateAmount}</p>}
        </div>
        {!driverAssist && <div className="field" data-invalid={invalid('rateUnit')}>
          <label htmlFor="svc-rate-unit">Pricing unit</label>
          <select id="svc-rate-unit" value={draft.rateUnit} onChange={set('rateUnit')}>
            <option value="hour">Per hour</option>
            <option value="day">Per day</option>
            {initial.rateUnit === 'session' && <option value="session">Per session</option>}
          </select>
          {errors.rateUnit && <p className="field__error">{errors.rateUnit}</p>}
        </div>}
        {!fixed && (
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-minimum">Minimum {draft.rateUnit}s</label>
            <input id="svc-minimum" type="number" min="1" step="1" value={draft.minimumUnits} onChange={set('minimumUnits')} required />
          </div>
        )}
      </div>
      {fixed && (
        <div className="form__row">
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-hours">Hours</label>
            <input id="svc-hours" type="number" min="0" max="24" value={draft.hours} onChange={set('hours')} />
          </div>
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-minutes">Minutes</label>
            <input id="svc-minutes" type="number" min="0" max="59" value={draft.minutes} onChange={set('minutes')} />
          </div>
        </div>
      )}
      {errors.durationMinutes && <p className="field__error">{errors.durationMinutes}</p>}

      <div className="form__row">
        <div className="field">
          <label htmlFor="svc-payment">Payment</label>
          <input id="svc-payment" value={draft.paymentTiming} onChange={set('paymentTiming')} />
        </div>
        <div className="field" data-invalid={invalid('imageUrl')}>
          <label htmlFor="svc-image">Image</label>
          <select id="svc-image" value={draft.imageUrl} onChange={set('imageUrl')}>
            {IMAGES.map((image) => (
              <option key={image.url} value={image.url}>
                {image.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field">
        <label htmlFor="svc-includes">
          What is included <span className="hint">(one per line, optional)</span>
        </label>
        <textarea id="svc-includes" value={draft.includesText} onChange={set('includesText')} />
      </div>

      <FieldBuilder fields={draft.fields} onChange={(fields) => setDraft((current) => ({ ...current, fields }))} />
      {errors.formFields && <p className="field__error">{errors.formFields}</p>}

      {draft.driverBookingSettings && (
        <DriverBookingEditor
          settings={draft.driverBookingSettings}
          errors={errors}
          onChange={(group, value) => {
            setErrors((current) => ({ ...current, [`driverBookingSettings.${group}`]: undefined }));
            setDraft((current) => ({
              ...current,
              driverBookingSettings: { ...current.driverBookingSettings, [group]: value }
            }));
          }}
        />
      )}

      {draft.driverBookingSettings?.vehicleOptions && (
        <VehicleOptionsEditor options={draft.driverBookingSettings.vehicleOptions} errors={errors} token={token}
          onChange={(vehicleOptions) => setDraft((current) => ({
            ...current, driverBookingSettings: { ...current.driverBookingSettings, vehicleOptions }
          }))} />
      )}

      <label className="check" style={{ marginTop: 'var(--s-6)' }}>
        <input type="checkbox" checked={draft.isActive} onChange={set('isActive')} />
        Active
      </label>

      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Back to catalog
        </button>
      </div>
    </form>
  );
}

// Manage existing services. `editing` and `draftRef` live in the parent so an
// unsaved form is still there after switching dashboard pages.
export default function ServicesPanel({ token, editing, setEditing, draftRef }) {
  const [services, setServices] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api('/admin/services', { token })
      .then((data) => setServices(data.services))
      .catch((loadError) => setError(loadError.message));
  }, [token]);

  useEffect(load, [load]);

  const keepDraft = useCallback(
    (draft) => {
      draftRef.current = draft;
    },
    [draftRef]
  );

  function open(next) {
    draftRef.current = null;
    setEditing(next);
  }

  function handleSaved(saved) {
    setServices((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    open(null);
  }

  async function reloadService(id) {
    const { services: latest } = await api('/admin/services', { token });
    setServices(latest);
    const service = latest.find((item) => item.id === id);
    if (!service) throw new Error('This service was deleted.');
    return toDraft(service);
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>Service catalog</h2>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {editing && (
        <ServiceEditor
          key={editing.id}
          initial={editing}
          savedDraft={draftRef.current}
          onDraft={keepDraft}
          token={token}
          onSaved={handleSaved}
          onReload={reloadService}
          onCancel={() => open(null)}
        />
      )}

      {!services && !error && <p className="loading-note">Loading services…</p>}

      {services?.length > 0 && !editing && (
        <ul className="svc-list">
          {services.map((service) => (
            <li key={service.id} className="svc-row">
              <div className="svc-row__main">
                <strong>{service.name}</strong>
                {!service.isActive && <span className="badge">Hidden</span>}
                <p className="muted">
                  {formatRate(service.rateAmount)} / {service.rateUnit} ·{' '}
                  {service.bookingQuantity ? `${formatQuantity(service.bookingQuantity.min, service.rateUnit)} minimum` : formatDuration(service.durationMinutes)} ·{' '}
                  {service.formFields.length} field{service.formFields.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="svc-row__actions">
                <button type="button" className="btn btn--ghost btn--small" onClick={() => open(toDraft(service))}>
                  Edit
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {services?.length === 0 && !editing && <p className="muted">No services in the catalog.</p>}
    </section>
  );
}
