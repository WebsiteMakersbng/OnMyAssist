import { t, useLocale } from '../../i18n.js';
import { tripPickupWindow } from '../../../../shared/driver-trip.mjs';
import { cloneElement, useId, useLayoutEffect, useRef, useState } from 'react';
import { DRIVER_BOOKING_GROUP_LABELS } from '../../driverBooking.js';
import { normalizePin } from './driverDraft.js';
import { isValidPostalCode } from '../../../../shared/pickup-area.mjs';
import { Calendar, Clock, Edit, Pin, Refresh } from '../Icons.jsx';
import PickupPicker from './PickupPicker.jsx';

function TripField({ name, label, value, error, onChange, short, optional, fieldClassName, icon, controlIcon, type = 'text', ...options }) {
  useLocale();
  const id = `trip-${name}`;
  const Control = type === 'textarea' ? 'textarea' : 'input';
  const withIcon = Boolean(controlIcon) && Control === 'input';
  const control = (
    <Control
      id={id}
      type={Control === 'input' ? type : undefined}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : undefined}
      {...options}
      className={withIcon ? 'has-control-icon' : options.className}
    />
  );
  return (
    <div className={`field${short ? ' field--half' : ''}${fieldClassName ? ` ${fieldClassName}` : ''}`} data-invalid={Boolean(error)}>
      <label htmlFor={id}>{icon && <span className="field__label-icon">{icon}</span>}{label}{optional && <> <span className="hint">{t('common.optional')}</span></>}</label>
      {withIcon ? (
        <div className="field__control-wrap">
          <span className="field__control-icon">{controlIcon}</span>
          {control}
        </div>
      ) : control}
      {error && <p id={`${id}-error`} className="field__error">{error}</p>}
    </div>
  );
}

function LocationPickerButton({ label, describedBy, buttonClassName = 'btn btn--ghost', summary, ...pickerProps }) {
  const id = useId();
  const opener = useRef(null);
  const [open, setOpen] = useState(false);

  function close() {
    setOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  }

  return (
    <>
      <button ref={opener} className={buttonClassName} type="button"
        aria-haspopup="dialog" aria-controls={open ? id : undefined}
        aria-describedby={describedBy} onClick={() => setOpen(true)}>{label}</button>
      {summary && cloneElement(summary, { onEdit: () => setOpen(true) })}
      {open && <PickupPicker id={id} title={label} onClose={close} {...pickerProps} />}
    </>
  );
}

function LocationSummary({ address, pin, postalCode, id, onEdit }) {
  const point = normalizePin(pin);
  const opener = useRef(null);
  const dialogRef = useRef(null);
  const [showFull, setShowFull] = useState(false);
  useLayoutEffect(() => {
    if (showFull) dialogRef.current?.showModal();
  }, [showFull]);
  if (!address && !point) return null;
  const coords = point ? `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}` : '';
  const verifiedCode = postalCode && isValidPostalCode(postalCode) ? postalCode.trim() : null;
  function closeFull() {
    setShowFull(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  return (
    <div className="location-summary" id={id}>
      <div className="location-summary__text">
        {address && (
          <button ref={opener} type="button" className="location-summary__address" title={address}
            onClick={() => setShowFull(true)}>{address}</button>
        )}
        {point && <span className="location-summary__coords">{coords}</span>}
        {verifiedCode && <span className="location-summary__coords">{t('booking.pickupPostalCode')}: {verifiedCode}</span>}
      </div>
      {onEdit && (
        <button type="button" className="location-summary__edit"
          aria-label={t('booking.editLocation')} title={t('booking.editLocation')} onClick={onEdit}>
          <Edit size={15} />
        </button>
      )}
      {showFull && address && (
        <dialog ref={dialogRef} className="dialog location-summary__dialog" aria-label={address}
          onClick={(event) => { if (event.target === event.currentTarget) closeFull(); }}
          onClose={() => setShowFull(false)}>
          <p>{address}</p>
          {point && <p className="location-summary__coords">{coords}</p>}
          <div className="pickup-actions">
            <button type="button" className="btn" autoFocus onClick={closeFull}>{t('common.close')}</button>
          </div>
        </dialog>
      )}
    </div>
  );
}

function PickupControls({ serviceId, areaId, address, pin, postalCode, postalProofEnabled, required, error, addressError, onPickup }) {
  const id = useId();
  return (
    <div className="field" data-invalid={Boolean(error || addressError)}>
      <p id={`${id}-policy`} className="hint" role="status">
        {required ? t('booking.pinRequired') : t('booking.pinOptional')}
      </p>
      {error && <p className="field__error" role="alert" id={`${id}-error`}>{error}</p>}
      {addressError && <p className="field__error" role="alert">{addressError}</p>}
      <div className="pickup-actions location-row">
        <LocationPickerButton label={t('booking.choosePickupMap')}
          buttonClassName="btn location-btn location-btn--pickup"
          summary={<LocationSummary address={address} pin={pin} postalCode={postalCode} />}
          describedBy={error ? `${id}-policy ${id}-error` : `${id}-policy`}
          serviceId={serviceId} areaId={areaId} address={address} pin={pin} postalProofEnabled={postalProofEnabled}
          pointRequired={!postalProofEnabled || required} onConfirm={onPickup} />
      </div>
    </div>
  );
}

export default function DriverTripFields({ driver, serviceId, areaId, pickupArea, errors, preference, pickupPinMode = false, onChoice, onTrip, onPickup, onDestination, onConfirm }) {
  useLocale();
  const { choices, pending, settings, trip, pin } = driver;
  const { date, lastDate } = tripPickupWindow();
  const scheduled = choices.timing === 'schedule';
  const round = choices.tripType === 'round_trip';
  const destinationError = errors['driverBooking.trip.destination'];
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
  const destinationPin = normalizePin(driver.destinationPin);
  const landmarkField = field('pickupLandmark', t('booking.landmark'), {
    maxLength: 255, optional: true, placeholder: t('booking.landmarkPlaceholder'),
    icon: <Pin size={15} />, controlIcon: <Pin size={16} />
  });

  const GROUP_LABEL_ICONS = {
    timing: <Calendar size={15} />,
    tripType: <Refresh size={15} />
  };
  const GROUP_CONTROL_ICONS = {
    timing: <Clock size={16} />,
    tripType: <Refresh size={16} />
  };

  function choiceField(group) {
    const label = DRIVER_BOOKING_GROUP_LABELS[group];
    const id = `trip-choice-${group}`;
    const options = settings[group].choices;
    const choice = options.find(({ id }) => id === choices[group]);
    const error = errors[`driverBooking.${group}`] || (pending.includes(group) && (
      choice ? t('booking.optionChanged') : t('booking.previousOptionUnavailable')
    ));
    return (
      <div className="field" key={group} data-invalid={Boolean(error)}>
        <label htmlFor={id}>{GROUP_LABEL_ICONS[group] && <span className="field__label-icon">{GROUP_LABEL_ICONS[group]}</span>}{label}</label>
        <div className="field__control-wrap">
          {GROUP_CONTROL_ICONS[group] && <span className="field__control-icon">{GROUP_CONTROL_ICONS[group]}</span>}
          <select
            id={id}
            className={GROUP_CONTROL_ICONS[group] ? 'has-control-icon' : undefined}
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
        </div>
        {error && <p className="field__error" id={`${id}-error`}>{error}</p>}
        {choice && pending.includes(group) && (
          <button className="text-link" type="button" onClick={() => onConfirm(group)}>Confirm {choice.label}</button>
        )}
      </div>
    );
  }

  return (
    <div className="fields trip-fields">
      <div className="trip-planning-choices">
        <div className="fields">
          {choiceField('timing')}
        </div>
        <div>{choiceField('tripType')}</div>
        {scheduled && (
          <div className="fields scheduled-fields">
            <p className="hint">{t('booking.pickupTimeNote')}</p>
            {field('schedule.date', t('booking.pickupDate'), { type: 'date', short: true, min: date, max: lastDate, required: true, icon: <Calendar size={15} />, controlIcon: <Calendar size={16} /> })}
            {field('schedule.time', t('booking.pickupTime'), { type: 'time', short: true, required: true, icon: <Clock size={15} />, controlIcon: <Clock size={16} /> })}
          </div>
        )}
      </div>

      {pickupArea ? (
        <div className="area-landmark">
          {pickupArea}
          {landmarkField}
        </div>
      ) : landmarkField}
      {!map.enabled && field('pickupAddress', t('booking.pickupAddress'), { maxLength: 500, required: true, icon: <Pin size={15} />, controlIcon: <Pin size={16} /> })}
      {map.enabled && (
        <PickupControls
          key={`${serviceId}:${settings.revision}`}
          serviceId={serviceId}
          areaId={areaId}
          address={trip.pickupAddress}
          pin={pin}
          postalCode={driver.postalProof ? driver.postalCode : undefined}
          postalProofEnabled={pickupPinMode}
          required={map.pinRequired}
          error={pinError}
          addressError={errors['driverBooking.trip.pickupAddress']}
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
      {choices.tripType === 'one_way' && (map.enabled ? (
        <div className="field" data-invalid={Boolean(destinationError)}>
          <div className="pickup-actions location-row">
            <LocationPickerButton key={settings.revision} label={t('booking.selectDestination')}
              buttonClassName="btn location-btn location-btn--destination"
              summary={<LocationSummary id="trip-destination-summary" address={trip.destination} pin={destinationPin} />}
              describedBy={destinationError ? 'trip-destination-error' : trip.destination ? 'trip-destination-summary' : undefined}
              serviceId={serviceId} address={trip.destination} pin={destinationPin}
              destination onConfirm={onDestination} />
          </div>
          {destinationError && <p id="trip-destination-error" className="field__error" role="alert">{destinationError}</p>}
        </div>
      ) : field('destination', t('booking.destination'), { type: 'textarea', maxLength: 500, required: true, icon: <Pin size={15} /> }))}
      {field('approxDistanceKm', t('booking.approxDistanceKm'), { type: 'number', min: '0.1', step: '0.1', optional: true, placeholder: t('booking.distancePlaceholder') })}

      {round && (
        <>
          {field('return.date', t('booking.returnDateOptional'), { type: 'date', short: true, min: scheduled ? trip.schedule?.date || date : date, icon: <Calendar size={15} />, controlIcon: <Calendar size={16} /> })}
          {field('return.time', t('booking.returnTimeOptional'), { type: 'time', short: true, icon: <Clock size={15} />, controlIcon: <Clock size={16} /> })}
        </>
      )}
      {preference}
    </div>
  );
}
