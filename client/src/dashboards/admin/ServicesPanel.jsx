import { t, useLocale } from '../../i18n.js';
import VehicleOptionsEditor from './VehicleOptionsEditor.jsx';
import { useCallback, useEffect, useState } from 'react';
import { FIELD_TYPES, PAYMENT_TIMING_OPTIONS, api, formatDuration, formatQuantity, formatRate } from '../../api.js';
import DriverBookingEditor, { bookingSettingsPayload } from './DriverBookingEditor.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';


const IMAGES = [
  { url: '/images/service-driver.jpg', label: t('role.employee') },
  { url: '/images/service-bodyguard.jpg', label: t('servicesPanel.protectionCategory') },
  { url: '/images/service-homehelp.jpg', label: t('servicesPanel.homeHelpCategory') },
  { url: '/images/hero-driver.jpg', label: t('servicesPanel.carInteriorCategory') },
  { url: '/images/about-office.jpg', label: t('mkt.office') },
  { url: '/images/service-rental.jpg', label: t('servicesPanel.bikesCategory') },
  { url: '/images/service-carwash.jpg', label: t('servicesPanel.carWashCategory') }
];

let draftId = 0;
const nextDraftId = () => `f${++draftId}`;

function toDraft(service) {
  return {
    id: service.id,
    slug: service.slug,
    name: service.name,
    category: service.category,
    tagline: service.tagline,
    description: service.description,
    rateAmount: String(service.rateAmount),
    rateUnit: service.driverBookingSettings ? t('card.hourWord') : service.rateUnit,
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

// AUD-071: blank draft for the create form. Starts paused; the
// server also forces is_active = 0 on create.
function blankDraft() {
  return {
    id: null,
    slug: '',
    name: '',
    category: '',
    tagline: '',
    description: '',
    rateAmount: '',
    rateUnit: 'hour',
    minimumUnits: 1,
    hours: 0,
    minutes: 0,
    paymentTiming: PAYMENT_TIMING_OPTIONS[0].value,
    imageUrl: IMAGES[0].url,
    includesText: '',
    isActive: false,
    driverBookingSettings: undefined,
    driverServiceRevision: undefined,
    fields: []
  };
}

function toPayload(draft) {
  return {
    slug: draft.slug || undefined,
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
  useLocale();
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
      <legend>{t('servicesPanel.customerFieldsTitle')}</legend>
      {fields.length === 0 && (
        <p className="muted">{t('servicesPanel.noFieldsText')}</p>
      )}
      {fields.map((field, index) => (
        <div className="builder__row" key={field.draftId}>
          <div className="field">
            <label htmlFor={`${field.draftId}-label`}>{t('servicesPanel.labelWord')}</label>
            <input
              id={`${field.draftId}-label`}
              value={field.label}
              onChange={(event) => update(index, { label: event.target.value })}
              placeholder={t('servicesPanel.examplePickupAddress')}
            />
          </div>
          <div className="field">
            <label htmlFor={`${field.draftId}-type`}>{t('servicesPanel.typeWord')}</label>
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
                {t('servicesPanel.optionsWord')} <span className="hint">{t('servicesPanel.commaSeparated')}</span>
              </label>
              <input
                id={`${field.draftId}-options`}
                value={field.optionsText}
                onChange={(event) => update(index, { optionsText: event.target.value })}
                placeholder={t('servicesPanel.exampleOptions')}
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
              {t('servicesPanel.requiredWord')}
            </label>
            <button type="button" className="icon-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`${t('driverEditor.moveWord')} ${field.label || t('servicesPanel.fieldWord')} ${t('driverEditor.upWord')}`}>
              ↑
            </button>
            <button type="button" className="icon-btn" onClick={() => move(index, 1)} disabled={index === fields.length - 1} aria-label={`${t('driverEditor.moveWord')} ${field.label || t('servicesPanel.fieldWord')} ${t('driverEditor.downWord')}`}>
              ↓
            </button>
            <button type="button" className="icon-btn icon-btn--danger" onClick={() => onChange(fields.filter((_, at) => at !== index))} aria-label={`${t('common.remove')} ${field.label || t('servicesPanel.fieldWord')}`}>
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
        {t('servicesPanel.addField')}
      </button>
    </fieldset>
  );
}

function ServiceEditor({ initial, savedDraft, onDraft, token, onSaved, onCancel, onReload }) {
  useLocale();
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
  const creating = draft.id == null;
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
      const result = creating
        ? await api('/admin/services', { method: 'POST', token, body: JSON.stringify(payload) })
        : await api(`/admin/services/${draft.id}`, { method: 'PUT', token, body: JSON.stringify(payload) });
      onSaved(result.service);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? t('booking.checkHighlightedFields') : saveError.message);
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
      if (key !== 'revision' && key !== 'vehicleOptions' && changed(original.driverBookingSettings[key], value)) {
        if (key === 'tripArea') {
          const saved = new Map(settings.tripArea.choices.map((choice) => [choice.id, choice]));
          const originalIds = new Set(original.driverBookingSettings.tripArea.choices.map(({ id }) => id));
          settings[key] = {
            ...value,
            choices: [
              ...value.choices.map((choice) => ({ ...choice, imageUrl: saved.get(choice.id)?.imageUrl })),
              ...settings.tripArea.choices.filter(({ id }) => !originalIds.has(id) && !value.choices.some((choice) => choice.id === id))
            ]
          };
        } else {
          settings[key] = value;
        }
      }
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
      <h3>{creating ? t('servicesPanel.addService') : `Edit ${initial.name}`}</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {conflict && (
        <div className="field">
          <p className="muted">{t('servicesPanel.reloadSavedText')}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={reloadSaved} disabled={saving}>
            {t('servicesPanel.reloadSaved')}
          </button>
        </div>
      )}

      {previousEdit && !conflict && (
        <div className="field">
          <p className="muted">{t('servicesPanel.restoreReviewText')}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={reapplyEdit} disabled={saving}>
            {t('servicesPanel.restoreEdits')}
          </button>
        </div>
      )}

      <div className="form__row">
        <div className="field" data-invalid={invalid('name')}>
          <label htmlFor="svc-name">{t('servicesPanel.serviceName')}</label>
          <input id="svc-name" value={draft.name} onChange={set('name')} required />
          {errors.name && <p className="field__error">{errors.name}</p>}
        </div>
        <div className="field" data-invalid={invalid('category')}>
          <label htmlFor="svc-category">{t('card.category')}</label>
          <input id="svc-category" value={draft.category} onChange={set('category')} placeholder={t('servicesPanel.exampleCategories')} />
          {errors.category && <p className="field__error">{errors.category}</p>}
        </div>
      </div>

      {creating && (
        <div className="field" data-invalid={invalid('slug')}>
          <label htmlFor="svc-slug">
            {t('servicesPanel.slugWord')} <span className="hint">{t('common.optional')}</span>
          </label>
          <input id="svc-slug" value={draft.slug || ''} onChange={set('slug')} placeholder={t('servicesPanel.slugExample')} />
          {errors.slug && <p className="field__error">{errors.slug}</p>}
        </div>
      )}

      <div className="field" data-invalid={invalid('tagline')}>
        <label htmlFor="svc-tagline">
          {t('servicesPanel.oneLineSummary')} <span className="hint">{t('common.optional')}</span>
        </label>
        <input id="svc-tagline" value={draft.tagline} onChange={set('tagline')} />
        {errors.tagline && <p className="field__error">{errors.tagline}</p>}
      </div>

      <div className="field" data-invalid={invalid('description')}>
        <label htmlFor="svc-description">{t('servicesPanel.description')}</label>
        <textarea id="svc-description" value={draft.description} onChange={set('description')} required />
        {errors.description && <p className="field__error">{errors.description}</p>}
      </div>

      <div className="form__row form__row--3">
        <div className="field" data-invalid={invalid('rateAmount')}>
          <label htmlFor="svc-price">{driverAssist ? t('servicesPanel.hourlyRateLabel') : t('servicesPanel.rateLabel')}</label>
          <input id="svc-price" type="number" min="0" step="1" inputMode="numeric" value={draft.rateAmount} onChange={set('rateAmount')} required />
          {errors.rateAmount && <p className="field__error">{errors.rateAmount}</p>}
        </div>
        {!driverAssist && <div className="field" data-invalid={invalid('rateUnit')}>
          <label htmlFor="svc-rate-unit">{t('servicesPanel.pricingUnit')}</label>
          <select id="svc-rate-unit" value={draft.rateUnit} onChange={set('rateUnit')}>
            <option value="hour">{t('servicesPanel.perHour')}</option>
            <option value="day">{t('servicesPanel.perDay')}</option>
            {initial.rateUnit === 'session' && <option value="session">{t('servicesPanel.perSession')}</option>}
          </select>
          {errors.rateUnit && <p className="field__error">{errors.rateUnit}</p>}
        </div>}
        {!fixed && (
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-minimum">{t('servicesPanel.minimumWord')} {draft.rateUnit}s</label>
            <input id="svc-minimum" type="number" min="1" step="1" value={draft.minimumUnits} onChange={set('minimumUnits')} required />
          </div>
        )}
      </div>
      {fixed && (
        <div className="form__row">
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-hours">{t('card.hours')}</label>
            <input id="svc-hours" type="number" min="0" max="24" value={draft.hours} onChange={set(t('card.hoursWord'))} />
          </div>
          <div className="field" data-invalid={invalid('durationMinutes')}>
            <label htmlFor="svc-minutes">{t('servicesPanel.minutes')}</label>
            <input id="svc-minutes" type="number" min="0" max="59" value={draft.minutes} onChange={set(t('card.minutesWord'))} />
          </div>
        </div>
      )}
      {errors.durationMinutes && <p className="field__error">{errors.durationMinutes}</p>}

      <div className="form__row">
        <div className="field">
          <label htmlFor="svc-payment">{t('services.payment')}</label>
          {/* AUD-071: fixed enum; a legacy stored value rides along as its
              own option so saving never corrupts existing data. New
              services are created paused (see blankDraft). */}
          <select id="svc-payment" value={draft.paymentTiming} onChange={set('paymentTiming')}>
            {!PAYMENT_TIMING_OPTIONS.some((option) => option.value === draft.paymentTiming) && (
              <option value={draft.paymentTiming}>{draft.paymentTiming} ({t('servicesPanel.currentSuffix')})</option>
            )}
            {PAYMENT_TIMING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="field" data-invalid={invalid('imageUrl')}>
          <label htmlFor="svc-image">{t('servicesPanel.imageWord')}</label>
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
          {t('servicesPanel.whatIsIncluded')} <span className="hint">{t('servicesPanel.onePerLine')}</span>
        </label>
        <textarea id="svc-includes" value={draft.includesText} onChange={set('includesText')} />
      </div>

      <FieldBuilder fields={draft.fields} onChange={(fields) => setDraft((current) => ({ ...current, fields }))} />
      {errors.formFields && <p className="field__error">{errors.formFields}</p>}

      {draft.driverBookingSettings && (
        <DriverBookingEditor
          settings={draft.driverBookingSettings}
          errors={errors}
          token={token}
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

      {creating ? (
        <p className="muted">{t('servicesPanel.startsPausedText')}</p>
      ) : (
        <label className="check" style={{ marginTop: 'var(--s-6)' }}>
          <input type="checkbox" checked={draft.isActive} onChange={set('isActive')} />
          {t('avail.online')}
        </label>
      )}

      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? t('profile.saving') : t('common.saveChanges')}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          {t('servicesPanel.backToCatalog')}
        </button>
      </div>
    </form>
  );
}

// Manage existing services. `editing` and `draftRef` live in the parent so an
// unsaved form is still there after switching dashboard pages.
export default function ServicesPanel({ token, editing, setEditing, draftRef }) {
  useLocale();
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
    setServices((current) => (current ?? []).some((item) => item.id === saved.id)
      ? current.map((item) => (item.id === saved.id ? saved : item))
      : [...(current ?? []), saved]);
    open(null);
  }

  async function reloadService(id) {
    const { services: latest } = await api('/admin/services', { token });
    setServices(latest);
    const service = latest.find((item) => item.id === id);
    if (!service) throw new Error(t('servicesPanel.deletedNotice'));
    return toDraft(service);
  }

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{t('adminOverview.serviceCatalog')}</h2>
        {!editing && (
          <button type="button" className="btn btn--small" onClick={() => open(blankDraft())}>
            {t('servicesPanel.addService')}
          </button>
        )}
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {editing && (
        <ServiceEditor
          key={editing.id ?? 'new'}
          initial={editing}
          savedDraft={draftRef.current}
          onDraft={keepDraft}
          token={token}
          onSaved={handleSaved}
          onReload={reloadService}
          onCancel={() => open(null)}
        />
      )}

      {!services && !error && <LoadingState label={t('home.loadingServices')} />}

      {services?.length > 0 && !editing && (
        <ul className="svc-list">
          {services.map((service) => (
            <li key={service.id} className="svc-row">
              <div className="svc-row__main">
                <strong>{service.name}</strong>
                {!service.isActive && <span className="badge">{t('servicesPanel.hiddenWord')}</span>}
                <p className="muted">
                  {formatRate(service.rateAmount)} / {service.rateUnit} ·{' '}
                  {service.bookingQuantity ? `${formatQuantity(service.bookingQuantity.min, service.rateUnit)} ${t('services.minimum')}` : formatDuration(service.durationMinutes)} ·{' '}
                  {service.formFields.length} field{service.formFields.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="svc-row__actions">
                <button type="button" className="btn btn--ghost btn--small" onClick={() => open(toDraft(service))}>
                  {t('common.edit')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {services?.length === 0 && !editing && (
        <EmptyState
          title={t('servicesPanel.noCatalog')}
          guidance={t('servicesPanel.noCatalogText')}
          actionLabel={t('servicesPanel.setupAreas')}
          actionTo="/dashboard/admin/areas"
        />
      )}
    </section>
  );
}
