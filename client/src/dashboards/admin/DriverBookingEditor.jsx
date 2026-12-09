import { DRIVER_BOOKING_GROUP_LABELS } from '../../driverBooking.js';

export function bookingSettingsPayload(settings) {
  if (!settings) return undefined;
  return {
    ...settings,
    vehicleOptions: settings.vehicleOptions && Object.fromEntries(Object.entries(settings.vehicleOptions).map(([group, choices]) => [
      group, choices.map(({ id, label, visible, image }) => ({ id, label, visible, image }))
    ])),
    tripArea: {
      ...settings.tripArea,
      choices: settings.tripArea.choices.map(({ rateInput, description, ...choice }) => {
        if (rateInput === undefined) return { ...choice, description: description?.trim() || null };
        const input = rateInput.trim();
        const match = /^(\d*)(?:\.(\d{1,2}))?$/.exec(input);
        const paise = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
        const ratePerKmPaise = input ? (Number.isSafeInteger(paise) ? paise : input) : null;
        return { ...choice, description: description?.trim() || null, ratePerKmPaise };
      })
    }
  };
}

function ChoiceGroup({ group, title, value, onChange, errors }) {
  const error = errors[`driverBookingSettings.${group}`];
  const { defaultId, choices } = value;
  const defaultVisible = choices.some(({ id, visible }) => id === defaultId && visible);
  const message = error || (!defaultVisible && 'Choose a visible default.');
  const errorId = `driver-booking-${group}-error`;

  function move(index, offset) {
    const next = [...choices];
    const target = index + offset;
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ ...value, choices: next });
  }

  function update(id, patch) {
    onChange({ ...value, choices: choices.map((choice) => choice.id === id ? { ...choice, ...patch } : choice) });
  }

  return (
    <fieldset className="builder" aria-describedby={message ? errorId : undefined}>
      <legend>{title}</legend>
      {group === 'driverPreference' && <p className="muted">On demand driver stays visible so every customer can book.</p>}
      {group === 'tripArea' && <p className="muted">Before enabling structured booking, add a description and a different rate for each category.</p>}
      {choices.map(({ id, label, visible, description, ratePerKmPaise, rateInput }, index) => {
        const inputId = `driver-booking-${id}`;
        const fixed = id === 'on_demand';
        const name = label.trim() || id.replaceAll('_', ' ');
        const path = `driverBookingSettings.tripArea.${id}`;
        const descriptionError = errors[`${path}.description`];
        const rateError = errors[`${path}.ratePerKmPaise`];
        return (
          <div className="builder__row" key={id}>
            <div className="field builder__options">
              <label htmlFor={inputId}>Choice {index + 1} label</label>
              <input id={inputId} value={label} onChange={(event) => update(id, { label: event.target.value })} required />
            </div>
            {group === 'tripArea' && (
              <>
                <div className="field builder__options" data-invalid={Boolean(descriptionError)}>
                  <label htmlFor={`${inputId}-description`}>{name} description</label>
                  <textarea
                    id={`${inputId}-description`}
                    value={description ?? ''}
                    maxLength={240}
                    aria-invalid={Boolean(descriptionError)}
                    aria-describedby={descriptionError ? `${inputId}-description-error` : undefined}
                    onChange={(event) => update(id, { description: event.target.value })}
                  />
                  {descriptionError && <p className="field__error" id={`${inputId}-description-error`}>{descriptionError}</p>}
                </div>
                <div className="field builder__options" data-invalid={Boolean(rateError)}>
                  <label htmlFor={`${inputId}-rate`}>{name} rate in ₹ per km</label>
                  <input
                    id={`${inputId}-rate`}
                    inputMode="decimal"
                    value={rateInput ?? (ratePerKmPaise == null ? '' : (ratePerKmPaise / 100).toFixed(2))}
                    aria-invalid={Boolean(rateError)}
                    aria-describedby={rateError ? `${inputId}-rate-error` : undefined}
                    onChange={(event) => update(id, { rateInput: event.target.value })}
                  />
                  {rateError && <p className="field__error" id={`${inputId}-rate-error`}>{rateError}</p>}
                </div>
              </>
            )}
            <div className="builder__controls">
              <label className="check">
                <input
                  type="checkbox"
                  checked={visible}
                  disabled={fixed}
                  onChange={(event) => update(id, { visible: event.target.checked })}
                  aria-label={`Show ${name}`}
                />
                Visible
              </label>
              <button type="button" className="icon-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${name} up`}>↑</button>
              <button type="button" className="icon-btn" onClick={() => move(index, 1)} disabled={index === choices.length - 1} aria-label={`Move ${name} down`}>↓</button>
            </div>
          </div>
        );
      })}
      <div className="field" data-invalid={String(!defaultVisible)}>
        <label htmlFor={`driver-booking-${group}-default`}>Default for {title.toLowerCase()}</label>
        <select
          id={`driver-booking-${group}-default`}
          value={defaultVisible ? defaultId : ''}
          aria-invalid={!defaultVisible}
          aria-describedby={message ? errorId : undefined}
          onChange={(event) => onChange({ ...value, defaultId: event.target.value })}
        >
          {!defaultVisible && <option value="" disabled>Choose a default</option>}
          {choices.filter(({ visible }) => visible).map(({ id, label }) => <option value={id} key={id}>{label || id.replaceAll('_', ' ')}</option>)}
        </select>
      </div>
      {message && <p className="field__error" id={errorId} role="status">{message}</p>}
    </fieldset>
  );
}

export default function DriverBookingEditor({ settings, errors, onChange }) {
  const { enabled, pinRequired } = settings.mapPickup;
  const mapError = errors['driverBookingSettings.mapPickup'];
  return (
    <fieldset className="builder">
      <legend>Driver Assist booking settings</legend>
      {errors.driverBookingSettings && <p className="field__error">{errors.driverBookingSettings}</p>}
      {Object.entries(DRIVER_BOOKING_GROUP_LABELS).map(([group, title]) => (
        <ChoiceGroup
          key={group}
          group={group}
          title={title}
          value={settings[group]}
          onChange={(value) => onChange(group, value)}
          errors={errors}
        />
      ))}
      <fieldset className="builder" aria-describedby={mapError ? 'driver-booking-map-error' : undefined}>
        <legend>Map pickup</legend>
        <div className="form__row">
          <label className="check">
            <input type="checkbox" checked={enabled} onChange={(event) => {
              const enabled = event.target.checked;
              onChange('mapPickup', { enabled, pinRequired: enabled && pinRequired });
            }} />
            Offer map pickup
          </label>
          <label className="check">
            <input type="checkbox" checked={pinRequired} disabled={!enabled} onChange={(event) => {
              onChange('mapPickup', { enabled, pinRequired: event.target.checked });
            }} />
            Require a confirmed pin
          </label>
        </div>
        {mapError && <p className="field__error" id="driver-booking-map-error">{mapError}</p>}
      </fieldset>
    </fieldset>
  );
}
