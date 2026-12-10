import { useEffect, useRef, useState } from 'react';
import { Pin } from './Icons.jsx';

const INPUT_TYPES = { text: 'text', number: 'number', phone: 'tel', email: 'email', date: 'date', time: 'time' };

// These sit two to a row; everything else takes the full width.
const SHORT_TYPES = ['date', 'time', 'number', 'select'];

export function today() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function LocationField({ id, value, onChange, describedBy }) {
  const [state, setState] = useState('idle');
  const [message, setMessage] = useState('');
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const current = value || { lat: '', lng: '' };

  function locate() {
    if (!window.isSecureContext) {
      setState('error');
      setMessage(
        'Your browser only shares location on a secure (https or localhost) address. Enter the coordinates below instead.'
      );
      return;
    }
    if (!navigator.geolocation) {
      setState('error');
      setMessage('This browser cannot share its location. Enter the coordinates below instead.');
      return;
    }
    setState('locating');
    setMessage('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!active.current) return;
        onChange({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
          accuracy: Math.round(position.coords.accuracy)
        });
        setState('done');
      },
      (geoError) => {
        if (!active.current) return;
        setState('error');
        setMessage(
          geoError.code === geoError.PERMISSION_DENIED
            ? 'Location permission was denied. Allow it in the browser, or enter the coordinates below.'
            : 'We could not read your location. Try again, or enter the coordinates below.'
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  }

  const setCoord = (key) => (event) => onChange({ ...current, accuracy: undefined, [key]: event.target.value });
  const hasFix = current.lat !== '' && current.lng !== '' && !Number.isNaN(Number(current.lat)) && !Number.isNaN(Number(current.lng));

  return (
    <div className="geo">
      <button type="button" className="btn btn--tint btn--small" onClick={locate} disabled={state === 'locating'}>
        <Pin /> {state === 'locating' ? 'Finding you…' : hasFix ? 'Update my location' : 'Use my current location'}
      </button>
      {message && <p className="geo__message">{message}</p>}
      <div className="geo__coords">
        <label>
          <span className="visually-hidden">Latitude</span>
          <input id={id} aria-invalid={describedBy ? true : undefined} aria-describedby={describedBy} inputMode="decimal" placeholder="Latitude" value={current.lat} onChange={setCoord('lat')} />
        </label>
        <label>
          <span className="visually-hidden">Longitude</span>
          <input aria-invalid={describedBy ? true : undefined} aria-describedby={describedBy} inputMode="decimal" placeholder="Longitude" value={current.lng} onChange={setCoord('lng')} />
        </label>
      </div>
      {hasFix && (
        <p className="geo__fix">
          <a className="text-link" href={`https://www.google.com/maps?q=${current.lat},${current.lng}`} target="_blank" rel="noreferrer">
            Check on the map
          </a>
          {current.accuracy != null && <span className="muted"> · accurate to about {current.accuracy} m</span>}
        </p>
      )}
    </div>
  );
}

// The pickup street, apartment, and landmark fields sit together in one
// compact group instead of each taking a full-width row.
const PICKUP_KEYS = ['pickup_address', 'pickup_apartment', 'pickup_landmark'];

// Renders the admin-defined request fields for one service.
export default function ServiceFields({ fields, answers, errors, onChange }) {
  function renderField(field) {
    const id = `answer-${field.key}`;
    const value = answers[field.key];
    const invalid = errors[field.key] ? 'true' : 'false';
    const common = {
      id,
      required: field.required,
      'aria-invalid': invalid,
      'aria-describedby': errors[field.key] ? `${id}-error` : undefined
    };
    const isPickup = PICKUP_KEYS.includes(field.key);

    let control;
    if (field.type === 'location') {
      control = <LocationField id={id} value={value} onChange={(next) => onChange(field.key, next)} />;
    } else if (field.type === 'textarea' && !isPickup) {
      control = <textarea {...common} value={value || ''} onChange={(event) => onChange(field.key, event.target.value)} />;
    } else if (field.type === 'select' && !isPickup) {
      control = (
        <select {...common} value={value || ''} onChange={(event) => onChange(field.key, event.target.value)}>
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    } else {
      control = (
        <input
          {...common}
          type={isPickup ? 'text' : INPUT_TYPES[field.type] || 'text'}
          min={!isPickup && field.type === 'date' ? today() : undefined}
          value={value || ''}
          onChange={(event) => onChange(field.key, event.target.value)}
        />
      );
    }

    const pickupClass = field.key === 'pickup_address'
      ? ' field--pickup-street'
      : isPickup ? ' field--pickup-secondary' : '';

    return (
      <div
        className={`field${SHORT_TYPES.includes(field.type) && !isPickup ? ' field--half' : ''}${pickupClass}`}
        key={field.key}
        data-invalid={invalid}
      >
        <label htmlFor={id}>
          {field.label} {!field.required && <span className="hint">(optional)</span>}
        </label>
        {control}
        {errors[field.key] && (
          <p className="field__error" id={`${id}-error`}>
            {errors[field.key]}
          </p>
        )}
      </div>
    );
  }

  const items = [];
  let pickupRendered = false;
  for (const field of fields) {
    if (PICKUP_KEYS.includes(field.key)) {
      if (!pickupRendered) {
        pickupRendered = true;
        const pickupFields = PICKUP_KEYS
          .map((key) => fields.find((entry) => entry.key === key))
          .filter(Boolean);
        items.push(
          <div className="pickup-address-fields" key="pickup-address-fields">
            {pickupFields.map(renderField)}
          </div>
        );
      }
    } else {
      items.push(renderField(field));
    }
  }

  return (
    <div className="fields">
      {items}
    </div>
  );
}
