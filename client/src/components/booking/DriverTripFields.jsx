import { t, useLocale } from '../../i18n.js';
import { tripPickupWindow } from '../../../../shared/driver-trip.mjs';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DRIVER_BOOKING_GROUP_LABELS } from '../../driverBooking.js';
import { normalizePin } from './driverDraft.js';
import PickupPicker from './PickupPicker.jsx';

function TripField({ name, label, value, error, onChange, short, optional, fieldClassName, type = 'text', ...options }) {
  useLocale();
  const id = `trip-${name}`;
  const Control = type === 'textarea' ? 'textarea' : 'input';
  return (
    <div className={`field${short ? ' field--half' : ''}${fieldClassName ? ` ${fieldClassName}` : ''}`} data-invalid={Boolean(error)}>
      <label htmlFor={id}>{label}{optional && <> <span className="hint">{t('common.optional')}</span></>}</label>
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
  useLocale();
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
        {required ? t('booking.pinRequired') : t('booking.pinOptional')}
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
        >{t('booking.getMyLocation')}</button>
        <button
          ref={mapButton}
          className="btn btn--ghost"
          type="button"
          aria-expanded={mode === 'map'}
          aria-controls={mode === 'map' ? id : undefined}
          aria-describedby={error ? `${id}-policy ${id}-error` : `${id}-policy`}
          onClick={(event) => toggle(event, 'map')}
        >{t('booking.choosePickupMap')}</button>
        <button
          className="btn btn--ghost"
          type="button"
          aria-expanded={mode === 'manual'}
          aria-controls={mode === 'manual' ? id : undefined}
          aria-describedby={error ? `${id}-policy ${id}-error` : `${id}-policy`}
          onClick={(event) => toggle(event, 'manual')}
        >{t('booking.enterCoordinates')}</button>
        {pin && (
          <button className="btn btn--ghost" type="button" onClick={() => {
            onPickup(address, undefined);
            setMode(null);
            mapButton.current?.focus();
          }}>{t('booking.clearPickupPin')}</button>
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

export default function DriverTripFields({ driver, serviceId, areaId, pickupArea, errors, favourites = [], onChoice, onTrip, onPickup, onConfirm, onFavourite }) {
  useLocale();
  const { choices, pending, settings, trip, pin } = driver;
  const { date, lastDate } = tripPickupWindow();
  const scheduled = choices.timing === 'schedule';
  const round = choices.tripType === 'round_trip';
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
    const error = errors[`driverBooking.${group}`] || (pending.includes(group) && (
      choice ? t('booking.optionChanged') : t('booking.previousOptionUnavailable')
    ));
    const favoriteError = errors['driverBooking.favoriteEmployeeId'];
    return (
      <div className="field" key={group} data-invalid={Boolean(error || favoriteError)}>
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          value={choices[group] || ''}
          disabled={options.length === 1 && Boolean(choice)}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChoice(group, event.target.value)}
        >
          {!choice && <option value="">{t('common.choose')}</option>}
          {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        {error && <p className="field__error" id={`${id}-error`}>{error}</p>}
        {group === 'driverPreference' && choices.driverPreference === 'favorite' && (
          <>
            <label htmlFor="trip-favourite-driver">{t('booking.favouriteDriver')}</label>
            <select
              id="trip-favourite-driver"
              value={driver.favoriteEmployeeId ?? ''}
              required
              aria-invalid={Boolean(favoriteError)}
              aria-describedby={favoriteError ? 'trip-favourite-error' : 'trip-favourite-hint'}
              onChange={(event) => onFavourite?.(event.target.value ? Number(event.target.value) : null)}
            >
              <option value="">{t('booking.chooseSavedDriver')}</option>
              {favourites.map((driverEntry) => (
                <option key={driverEntry.employeeId} value={driverEntry.employeeId}>
                  {driverEntry.displayName}
                </option>
              ))}
            </select>
            {favourites.length === 0 && (
              <p className="hint" id="trip-favourite-hint">
                {t('booking.noSavedDrivers')}
              </p>
            )}
            {favoriteError && <p className="field__error" id="trip-favourite-error">{favoriteError}</p>}
          </>
        )}
        {choice && choice.id !== 'favorite' && pending.includes(group) && (
          <button className="text-link" type="button" onClick={() => onConfirm(group)}>Confirm {choice.label}</button>
        )}
        {group === 'timing' && choices.timing === 'pickup_now' && (
          <p className="hint">{t('booking.earliestDriverText')}</p>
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
              <p className="hint">{t('booking.pickupTimeNote')}</p>
              {field('schedule.date', t('booking.pickupDate'), { type: 'date', min: date, max: lastDate, required: true })}
              {field('schedule.time', t('booking.pickupTime'), { type: 'time', required: true })}
            </>
          )}
        </div>
        <div>{choiceField('tripType')}</div>
      </div>

      {pickupArea}
      <div className="pickup-address-fields">
        {field('pickupAddress', t('booking.pickupAddress'), { maxLength: 500, required: true, fieldClassName: 'field--pickup-street' })}
        {field('pickupApartment', t('booking.apartmentFloor'), { maxLength: 255, optional: true, fieldClassName: 'field--pickup-secondary' })}
        {field('pickupLandmark', t('booking.landmark'), { maxLength: 255, optional: true, fieldClassName: 'field--pickup-secondary' })}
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
            {map.pinRequired ? t('booking.pinNowRequired') : t('booking.pinPolicyChanged')}
          </p>
          {(!map.pinRequired || normalizePin(pin)) && (
            <button className="text-link" type="button" aria-describedby="trip-pin-policy" onClick={() => onConfirm('pickupPin')}>
              {t('booking.confirmPickup')}
            </button>
          )}
        </div>
      )}
      {field('destination', t('booking.destination'), { type: 'textarea', maxLength: 500, required: true })}
      {field('approxDistanceKm', t('booking.approxDistanceKm'), { type: 'number', min: '0.1', step: '0.1', optional: true })}
      <p className="hint">{t('booking.distanceEstimateNote')}</p>

      {round && (
        <>
          <p className="hint">{t('booking.returnNote')}</p>
          {field('return.date', t('booking.returnDateOptional'), { type: 'date', short: true, min: scheduled ? trip.schedule?.date || date : date })}
          {field('return.time', t('booking.returnTimeOptional'), { type: 'time', short: true })}
        </>
      )}
      {choiceField('driverPreference')}
    </div>
  );
}
