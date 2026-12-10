import { tripPickupWindow } from '../../../../shared/driver-trip.mjs';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DRIVER_BOOKING_GROUP_LABELS, formatDistanceRate } from '../../driverBooking.js';
import { normalizePin, selectedCategory } from './driverDraft.js';
import PickupPicker from './PickupPicker.jsx';

function TripField({ name, label, value, error, onChange, short, optional, fieldClassName, type = 'text', ...options }) {
  const id = `trip-${name}`;
  const Control = type === 'textarea' ? 'textarea' : 'input';
  return (
    <div className={`field${short ? ' field--half' : ''}${fieldClassName ? ` ${fieldClassName}` : ''}`} data-invalid={Boolean(error)}>
      <label htmlFor={id}>{label}{optional && <> <span className="hint">(optional)</span></>}</label>
      <Control
        id={id}
        type={Control === 'input' ? type : undefined}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        {...options}
      />
      {error && <p id={`${id}-error`} className="field__error">{error}</p>}
    </div>
  );
}

function PickupControls({ serviceId, areaId, address, pin, required, error, onPickup }) {
  const id = useId();
  const mapButton = useRef(null);
  const opener = useRef(null);
  const picker = useRef(null);
  const [mode, setMode] = useState(null);

  useLayoutEffect(() => {
    setMode(null);
  }, [address]);

  function toggle(event, nextMode) {
    opener.current = event.currentTarget;
    setMode(mode === nextMode ? null : nextMode);
  }

  function close() {
    setMode(null);
    opener.current?.focus();
  }

  return (
    <div className="field" data-invalid={Boolean(error)}>
      <p id={`${id}-policy`} className="hint" role="status">
        {required ? 'A confirmed pickup pin is required.' : 'A pickup pin is optional.'}
        {pin && <> Confirmed pin · {pin.lat}, {pin.lng}</>}
      </p>
      {error && <p className="field__error" role="alert" id={`${id}-error`}>{error}</p>}
      <div className="pickup-actions">
        <button
          className="btn btn--ghost"
          type="button"
          aria-expanded={mode === 'map'}
          aria-controls={mode === 'map' ? id : undefined}
          onClick={(event) => {
            opener.current = event.currentTarget;
            flushSync(() => setMode('map'));
            picker.current?.locate();
          }}
        >Get my location</button>
        <button
          ref={mapButton}
          className="btn btn--ghost"
          type="button"
          aria-expanded={mode === 'map'}
          aria-controls={mode === 'map' ? id : undefined}
          aria-describedby={error ? `${id}-policy ${id}-error` : `${id}-policy`}
          onClick={(event) => toggle(event, 'map')}
        >Choose pickup on map</button>
        <button
          className="btn btn--ghost"
          type="button"
          aria-expanded={mode === 'manual'}
          aria-controls={mode === 'manual' ? id : undefined}
          aria-describedby={error ? `${id}-policy ${id}-error` : `${id}-policy`}
          onClick={(event) => toggle(event, 'manual')}
        >Enter coordinates</button>
        {pin && (
          <button className="btn btn--ghost" type="button" onClick={() => {
            onPickup(address, undefined);
            setMode(null);
            mapButton.current?.focus();
          }}>Clear pickup pin</button>
        )}
      </div>
      {mode && (
        <PickupPicker
          key={mode}
          ref={picker}
          id={id}
          mode={mode}
          serviceId={serviceId}
          areaId={areaId}
          address={address}
          pin={pin}
          onClose={close}
          onConfirm={onPickup}
        />
      )}
    </div>
  );
}

export default function DriverTripFields({ checkout, driver, serviceId, areaId, pickupArea, errors, onChoice, onTrip, onPickup, onConfirm }) {
  const { choices, pending, settings, trip, pin } = driver;
  const { date, lastDate } = tripPickupWindow();
  const scheduled = choices.timing === 'schedule';
  const round = choices.tripType === 'round_trip';
  const category = selectedCategory(driver);
  function field(name, label, props) {
    const [key, sub] = name.split('.');
    return <TripField
      name={name}
      label={label}
      value={sub ? trip[key]?.[sub] : trip[key]}
      error={errors[`driverBooking.trip.${name}`]}
      onChange={(value) => onTrip(key, sub ? { ...trip[key], [sub]: value } : value, name)}
      {...props}
    />;
  }
  const pinError = errors['driverBooking.pickupPin'];
  const map = settings.mapPickup;

  function choiceField(group) {
    const label = DRIVER_BOOKING_GROUP_LABELS[group];
    const id = `trip-choice-${group}`;
    const options = settings[group].choices;
    const choice = options.find(({ id }) => id === choices[group]);
    const favoriteUnavailable = group === 'driverPreference' && options.some(({ id }) => id === 'favorite');
    const error = errors[`driverBooking.${group}`] || (pending.includes(group) && (
      choice ? 'This option changed. Confirm it or choose another.' : 'Your previous option is unavailable. Choose again.'
    ));
    return (
      <div className="field" key={group} data-invalid={Boolean(error)}>
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          value={choices[group] || ''}
          disabled={options.length === 1 && Boolean(choice)}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={
            [error && `${id}-error`, favoriteUnavailable && 'trip-favorite-hint', group === 'tripArea' && 'trip-category-rates'].filter(Boolean).join(' ') || undefined
          }
          onChange={(event) => onChoice(group, event.target.value)}
        >
          {!choice && <option value="">Choose…</option>}
          {options.map(({ id, label }) => <option key={id} value={id} disabled={group === 'driverPreference' && id === 'favorite'}>{label}</option>)}
        </select>
        {error && <p className="field__error" id={`${id}-error`}>{error}</p>}
        {favoriteUnavailable && <p className="hint" id="trip-favorite-hint">Favorite drivers are currently unavailable. Choose the on demand option.</p>}
        {choice && choice.id !== 'favorite' && pending.includes(group) && (
          <button className="text-link" type="button" onClick={() => onConfirm(group)}>Confirm {choice.label}</button>
        )}
        {group === 'timing' && choices.timing === 'pickup_now' && (
          <p className="hint">We’ll request the earliest available driver. Dispatch will confirm availability and give you a pickup estimate.</p>
        )}
        {group === 'tripArea' && (
          <>
            <dl className="trip-categories" id="trip-category-rates">
              {options.map(({ id, label, description, ratePerKmPaise }) => (
                <div key={id}>
                  <dt>{label}{!checkout && <> · {formatDistanceRate(ratePerKmPaise)}</>}</dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
            {!checkout && category && <p className="hint" role="status">
              Selected distance rate <strong>{formatDistanceRate(category.ratePerKmPaise)}</strong>
            </p>}
            {!checkout && <p className="hint">Dispatch will confirm the billable distance and total by phone or message.</p>}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="fields trip-fields">
      <div className="trip-planning-choices">
        <div className="fields">
          {choiceField('timing')}
          {scheduled && (
            <>
              <p className="hint">Pickup times are in Hyderabad time. You can schedule up to one calendar month ahead.</p>
              {field('schedule.date', 'Pickup date', { type: 'date', min: date, max: lastDate, required: true })}
              {field('schedule.time', 'Pickup time', { type: 'time', required: true })}
            </>
          )}
        </div>
        <div>{choiceField('tripType')}</div>
      </div>

      {pickupArea}
      <div className="pickup-address-fields">
        {field('pickupAddress', 'Pickup / street address', { maxLength: 500, required: true, fieldClassName: 'field--pickup-street' })}
        {field('pickupApartment', 'Apartment / home name and floor', { maxLength: 255, optional: true, fieldClassName: 'field--pickup-secondary' })}
        {field('pickupLandmark', 'Landmark', { maxLength: 255, optional: true, fieldClassName: 'field--pickup-secondary' })}
      </div>
      {map.enabled && (
        <PickupControls
          key={`${serviceId}:${settings.revision}`}
          serviceId={serviceId}
          areaId={areaId}
          address={trip.pickupAddress}
          pin={pin}
          required={map.pinRequired}
          error={pinError}
          onPickup={onPickup}
        />
      )}
      {pending.includes('pickupPin') && (
        <div className="field" data-invalid={!map.enabled && Boolean(pinError)}>
          <p className="hint" id="trip-pin-policy">
            {map.pinRequired ? 'Pickup now requires a valid pin.' : 'The pickup pin policy changed. Check your pickup address.'}
          </p>
          {(!map.pinRequired || normalizePin(pin)) && (
            <button className="text-link" type="button" aria-describedby="trip-pin-policy" onClick={() => onConfirm('pickupPin')}>
              Confirm pickup
            </button>
          )}
        </div>
      )}
      {field('destination', 'Destination', { type: 'textarea', maxLength: 500, required: true })}

      {round && (
        <>
          <p className="hint">Your driver returns to the pickup address. You can add a return date and time in Hyderabad time.</p>
          {field('return.date', 'Return date (optional)', { type: 'date', short: true, min: scheduled ? trip.schedule?.date || date : date })}
          {field('return.time', 'Return time (optional)', { type: 'time', short: true })}
        </>
      )}
      {choiceField('tripArea')}
      {choiceField('driverPreference')}
    </div>
  );
}
