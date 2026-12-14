import { t, useLocale } from '../i18n.js';
import { useEffect, useRef, useState } from 'react';
import { Briefcase, Calendar, Clock, Edit, Mail, Phone, Pin, Tag } from './Icons.jsx';

const INPUT_TYPES = { text: 'text', number: 'number', phone: 'tel', email: 'email', date: 'date', time: 'time' };

// These sit two to a row; everything else takes the full width.
const SHORT_TYPES = ['date', 'time', 'number', 'select'];

export function today() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function LocationField({ id, value, onChange, describedBy }) {
  useLocale();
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
        t('field.secureLocationNotice')
      );
      return;
    }
    if (!navigator.geolocation) {
      setState('error');
      setMessage(t('field.noLocationNotice'));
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
            ? t('field.locationDenied')
            : t('field.locationUnreadable')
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
        <Pin /> {state === 'locating' ? t('field.findingYou') : hasFix ? t('field.updateLocation') : t('field.useMyLocation')}
      </button>
      {message && <p className="geo__message">{message}</p>}
      <div className="geo__coords">
        <label>
          <span className="visually-hidden">{t('field.latitude')}</span>
          <input id={id} aria-invalid={describedBy ? true : undefined} aria-describedby={describedBy} inputMode="decimal" placeholder={t('field.latitude')} value={current.lat} onChange={setCoord('lat')} />
        </label>
        <label>
          <span className="visually-hidden">{t('field.longitude')}</span>
          <input aria-invalid={describedBy ? true : undefined} aria-describedby={describedBy} inputMode="decimal" placeholder={t('field.longitude')} value={current.lng} onChange={setCoord('lng')} />
        </label>
      </div>
      {hasFix && (
        <p className="geo__fix">
          <a className="text-link" href={`https://www.google.com/maps?q=${current.lat},${current.lng}`} target="_blank" rel="noreferrer">
            {t('field.checkOnMap')}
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

const FIELD_ICONS = {
  date: Calendar,
  time: Clock,
  phone: Phone,
  email: Mail,
  location: Pin,
  number: Tag,
  select: Tag,
  text: Edit,
  textarea: Edit
};

const PICKUP_ICONS = {
  pickup_address: Pin,
  pickup_apartment: Briefcase,
  pickup_landmark: Pin
};

// Renders the admin-defined request fields for one service.
export default function ServiceFields({ fields, answers, errors, onChange }) {
  useLocale();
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
    const FieldIcon = PICKUP_ICONS[field.key] || FIELD_ICONS[field.type] || Edit;
    const wrapIcon = field.type !== 'location' && field.type !== 'textarea';

    let control;
    if (field.type === 'location') {
      control = <LocationField id={id} value={value} onChange={(next) => onChange(field.key, next)} />;
    } else if (field.type === 'textarea' && !isPickup) {
      control = <textarea {...common} value={value || ''} onChange={(event) => onChange(field.key, event.target.value)} />;
    } else if (field.type === 'select' && !isPickup) {
      control = (
        <select {...common} className={wrapIcon ? 'has-control-icon' : undefined} value={value || ''} onChange={(event) => onChange(field.key, event.target.value)}>
          <option value="">{t('common.choose')}</option>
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
          className={wrapIcon ? 'has-control-icon' : undefined}
          type={isPickup ? 'text' : INPUT_TYPES[field.type] || 'text'}
          min={!isPickup && field.type === 'date' ? today() : undefined}
          value={value || ''}
          onChange={(event) => onChange(field.key, event.target.value)}
        />
      );
    }
    if (wrapIcon) {
      control = (
        <div className="field__control-wrap">
          <span className="field__control-icon"><FieldIcon size={16} /></span>
          {control}
        </div>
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
          <span className="field__label-icon"><FieldIcon size={15} /></span>{field.label} {!field.required && <span className="hint">{t('common.optional')}</span>}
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
