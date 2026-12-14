import { t, useLocale } from '../../i18n.js';
import { useEffect, useId, useRef, useState } from 'react';
import { normalizeRiderPhone, phoneDigits, RIDER_CITY_MAX_LENGTH } from '../../../../shared/driver-trip.mjs';
import {
  ADD_CONTACT,
  clearRiderContact,
  contactToRider,
  detachRider,
  RIDER_CONTACT,
  RIDER_SELF,
  riderChoices,
  validateContactForm
} from './riderDraft.js';
import { IdCard, Phone, Pin, Users } from '../Icons.jsx';

function emptyForm() {
  return { name: '', phone: '', city: '' };
}

// t('rider.whoIsTripFor') for both Driver Assist modes.
export default function RiderFields({
  rider,
  service,
  errors,
  accountPhone,
  selfPhone = '',
  onSelfPhoneChange = () => {},
  accountRefreshFailed = false,
  onRetryAccount = () => {},
  contacts,
  failed,
  loading,
  busy,
  news,
  removedNotice,
  onChange,
  onRetryContacts,
  onOpenContacts = () => {},
  onSaveContact,
  onRemoveContact
}) {
  useLocale();
  const baseId = useId();
  const choices = riderChoices(service);
  const canPickSelf = choices.some(({ kind }) => kind === RIDER_SELF);
  const canPickContact = choices.some(({ kind }) => kind === RIDER_CONTACT);
  const selfLabel = choices.find(({ kind }) => kind === RIDER_SELF)?.label ?? t('review.forMe');
  const [mode, setMode] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formErrors, setFormErrors] = useState({});
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [actionError, setActionError] = useState('');
  const saveId = useRef(null);
  const selectRef = useRef(null);
  const addButtonRef = useRef(null);
  const focusNext = useRef(false);

  const saved = contacts ?? [];
  const selected = rider?.contactId ? saved.find(({ id }) => id === rider.contactId) : null;
  const missing = Boolean(rider?.contactId && !loading && !failed && !selected);
  const tripOnly = rider?.kind === RIDER_CONTACT && (!rider.contactId || missing || rider.detached);
  // With one allowed choice the control is read only, like the other choice lists.
  const readOnly = choices.length === 1 && !tripOnly;
  const validAccountPhone = normalizeRiderPhone(accountPhone);
  const listValue = mode === 'add' ? ADD_CONTACT
    : selected ? selected.id
      : rider?.kind === RIDER_SELF && canPickSelf ? RIDER_SELF
        : '';

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    if (mode === 'add') return;
    if (selectRef.current) selectRef.current.focus();
    else addButtonRef.current?.focus();
  }, [mode, confirmRemove, loading]);

  function closeAdd() {
    setMode(null);
    setForm(emptyForm());
    setFormErrors({});
    setActionError('');
    saveId.current = null;
  }

  function change(event) {
    const value = event.target.value;
    setActionError('');
    setConfirmRemove(false);
    if (value === ADD_CONTACT) {
      setMode('add');
      setForm(emptyForm());
      setFormErrors({});
      saveId.current = null;
      return;
    }
    if (mode === 'add') {
      closeAdd();
      focusNext.current = true;
    }
    if (value === RIDER_SELF) {
      onChange({ kind: RIDER_SELF, contactId: null, copy: null, detached: false });
      return;
    }
    const contact = saved.find(({ id }) => id === value);
    onChange(contact ? contactToRider(contact) : clearRiderContact());
  }

  async function submitAdd() {
    const found = validateContactForm(form);
    setFormErrors(found);
    if (Object.keys(found).length) return;
    saveId.current ??= crypto.randomUUID();
    setActionError('');
    try {
      const contact = await onSaveContact({ ...form }, { id: saveId.current });
      if (!contact) return;
      onChange(contactToRider(contact));
      closeAdd();
      focusNext.current = true;
    } catch (failure) {
      if (failure.code === 'trip_contact_conflict' || failure.code === 'trip_contact_removed') {
        saveId.current = null;
        if (failure.code === 'trip_contact_removed') {
          // Reload the confirmed list; the previous rider selection stays as it is.
          onRetryContacts();
          setActionError(t('rider.contactRemoved'));
        } else {
          setActionError(t('rider.contactSaveFailed'));
        }
      } else {
        setActionError(failure.message);
      }
    }
  }

  async function removeSelected() {
    if (!selected) return;
    setActionError('');
    try {
      const removed = await onRemoveContact(selected.id);
      if (!removed) return;
      onChange(detachRider(rider));
      setConfirmRemove(false);
      focusNext.current = true;
    } catch (failure) {
      setActionError(failure.message);
    }
  }

  const riderErrors = errors ?? {};
  const selfPhoneError = riderErrors.selfPhone;
  const nameError = riderErrors[`driverBooking.trip.riderContact.name`] ?? riderErrors['rider.name'];
  const phoneError = riderErrors[`driverBooking.trip.riderContact.phone`] ?? riderErrors['rider.phone'];
  const cityError = riderErrors[`driverBooking.trip.riderContact.city`] ?? riderErrors['rider.city'];
  const distinctBackup = (phone) => (
    validAccountPhone && phone && phoneDigits(validAccountPhone) !== phoneDigits(phone) ? validAccountPhone : null
  );
  // The blank option covers three states: no contact picked yet, a contact removed
  // elsewhere (This trip only), or an add form that was cancelled.
  const placeholder = !selected && !readOnly
    ? tripOnly && rider?.copy ? t('review.thisTripOnly') : canPickContact ? t('rider.chooseSavedContact') : null
    : null;

  return (
    <div className="fields rider-fields">
      <div className="field" data-invalid={Boolean(riderErrors.rider || (!rider?.copy && (nameError || phoneError || cityError)))}>
        <label htmlFor={`${baseId}-choice`}><span className="field__label-icon"><Users size={15} /></span>{t('rider.whoIsTripFor')}</label>
        <div className="field__control-wrap">
          <span className="field__control-icon"><Users size={16} /></span>
          <select
            id={`${baseId}-choice`}
            className="has-control-icon"
            ref={selectRef}
          value={listValue}
          disabled={readOnly || (!canPickSelf && !canPickContact)}
          aria-invalid={Boolean(riderErrors.rider)}
          aria-describedby={riderErrors.rider ? `${baseId}-choice-error` : undefined}
          onFocus={onOpenContacts}
          onPointerDown={onOpenContacts}
          onChange={change}
        >
          {canPickSelf && <option value={RIDER_SELF}>{selfLabel}</option>}
          {placeholder && <option value="">{placeholder}</option>}
          {saved.map((contact) => (
            <option key={contact.id} value={contact.id}>
              {contact.name} · {contact.phone}
            </option>
          ))}
          {canPickContact && <option value={ADD_CONTACT}>{t('rider.addContactEllipsis')}</option>}
          </select>
        </div>
        {riderErrors.rider && <p className="field__error" id={`${baseId}-choice-error`}>{riderErrors.rider}</p>}
        {loading && <p className="hint" role="status">{t('rider.loadingContacts')}</p>}
        {failed && (
          <p className="hint" role="status">
            Your saved contacts did not load.{' '}
            <button type="button" className="text-link" onClick={onRetryContacts} disabled={busy}>{t('common.retry')}</button>
          </p>
        )}
        {!loading && !failed && saved.length === 0 && canPickContact && mode !== 'add' && (
          <p className="hint">{t('rider.noContacts')}</p>
        )}
        {news && <p className="hint" role="status">{news}</p>}
        {removedNotice && <p className="hint" role="status">{removedNotice}</p>}
      </div>

      {rider?.kind === RIDER_SELF && mode !== 'add' && (
        validAccountPhone ? (
          <div className="rider-fields__note">
            <p className="hint">{t('rider.accountMobile')} <strong>{validAccountPhone}</strong></p>
            {selfPhoneError && <p className="field__error">{selfPhoneError}</p>}
          </div>
        ) : (
          <div className="field" data-invalid={Boolean(selfPhoneError)}>
            <label htmlFor={`${baseId}-self-phone`}><span className="field__label-icon"><Phone size={15} /></span>{t('rider.yourMobile')}</label>
            <div className="field__control-wrap">
              <span className="field__control-icon"><Phone size={16} /></span>
              <input
                id={`${baseId}-self-phone`}
                className="has-control-icon"
                type="tel"
                maxLength={20}
                required
                value={selfPhone}
                autoComplete="tel"
                aria-invalid={Boolean(selfPhoneError)}
                aria-describedby={selfPhoneError ? `${baseId}-self-phone-error` : `${baseId}-self-phone-hint`}
                onChange={(event) => onSelfPhoneChange(event.target.value)}
              />
            </div>
            <p className="hint" id={`${baseId}-self-phone-hint`}>
              {t('rider.tripOnlyNote')}
            </p>
            {selfPhoneError && (
              <p className="field__error" id={`${baseId}-self-phone-error`}>{selfPhoneError}</p>
            )}
          </div>
        )
      )}

      {accountRefreshFailed && mode !== 'add' && (
        <p className="hint" role="status">
          Your account mobile could not be refreshed.{' '}
          <button type="button" className="text-link" onClick={onRetryAccount}>{t('common.retry')}</button>
        </p>
      )}

      {tripOnly && rider?.copy && mode !== 'add' && (
        <div className="rider-fields__trip-only">
          <p role="status"><strong>{t('review.thisTripOnly')}</strong></p>
          <p className="hint">{rider.copy.name} · {rider.copy.phone}{rider.copy.city ? ` · ${rider.copy.city}` : ''}</p>
          {distinctBackup(rider.copy.phone) && (
            <p className="hint">Backup mobile: {distinctBackup(rider.copy.phone)}</p>
          )}
          {canPickContact && (
            <button
              type="button"
              ref={addButtonRef}
              className="text-link"
              onClick={() => {
                setMode('add');
                setForm(emptyForm());
                setFormErrors({});
                saveId.current = null;
              }}
              disabled={busy}
            >{t('rider.addContact')}</button>
          )}
        </div>
      )}

      {selected && mode !== 'add' && (
        <>
          <p className="hint">
            Dispatch calls {selected.name} on {selected.phone}.
            {distinctBackup(selected.phone) && <> Backup mobile: {distinctBackup(selected.phone)}.</>}
          </p>
          {!confirmRemove && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setConfirmRemove(true)} disabled={busy}>
              {t('rider.removeContact')}
            </button>
          )}
        </>
      )}

      {confirmRemove && selected && mode !== 'add' && (
        <div className="rider-fields__confirm" role="group" aria-labelledby={`${baseId}-remove`}>
          <p id={`${baseId}-remove`}>Remove {selected.name} from your saved contacts? This trip keeps the rider details.</p>
          <div className="rider-fields__actions">
            <button type="button" className="btn btn--danger btn--small" onClick={removeSelected} disabled={busy}>
              {busy ? t('rider.removing') : t('rider.removeContact')}
            </button>
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setConfirmRemove(false)} disabled={busy}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {actionError && mode !== 'add' && <p className="alert" role="alert">{actionError}</p>}

      {mode === 'add' && (
        <fieldset className="builder rider-fields__add">
          <legend>{t('rider.addContact')}</legend>
          <p className="hint">{t('rider.savedAvailableNote')}</p>
          {actionError && <p className="alert" role="alert">{actionError}</p>}
          <div className="field" data-invalid={Boolean(formErrors.name)}>
            <label htmlFor={`${baseId}-name`}><span className="field__label-icon"><IdCard size={15} /></span>{t('rider.contactName')}</label>
            <div className="field__control-wrap">
              <span className="field__control-icon"><IdCard size={16} /></span>
              <input
                id={`${baseId}-name`}
                className="has-control-icon"
                value={form.name}
                maxLength={120}
                autoComplete="off"
                aria-invalid={Boolean(formErrors.name)}
                aria-describedby={formErrors.name ? `${baseId}-name-error` : undefined}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>
            {formErrors.name && <p className="field__error" id={`${baseId}-name-error`}>{formErrors.name}</p>}
          </div>
          <div className="field" data-invalid={Boolean(formErrors.phone)}>
            <label htmlFor={`${baseId}-phone`}><span className="field__label-icon"><Phone size={15} /></span>{t('register.mobileNumber')}</label>
            <div className="field__control-wrap">
              <span className="field__control-icon"><Phone size={16} /></span>
              <input
                id={`${baseId}-phone`}
                className="has-control-icon"
                type="tel"
                maxLength={20}
                value={form.phone}
                autoComplete="off"
                aria-invalid={Boolean(formErrors.phone)}
                aria-describedby={formErrors.phone ? `${baseId}-phone-error` : undefined}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </div>
            {formErrors.phone && <p className="field__error" id={`${baseId}-phone-error`}>{formErrors.phone}</p>}
          </div>
          <div className="field" data-invalid={Boolean(formErrors.city)}>
            <label htmlFor={`${baseId}-city`}><span className="field__label-icon"><Pin size={15} /></span>{t('rider.city')}</label>
            <div className="field__control-wrap">
              <span className="field__control-icon"><Pin size={16} /></span>
              <input
                id={`${baseId}-city`}
                className="has-control-icon"
                maxLength={RIDER_CITY_MAX_LENGTH}
                value={form.city}
                autoComplete="address-level2"
                aria-invalid={Boolean(formErrors.city)}
                aria-describedby={formErrors.city ? `${baseId}-city-error` : undefined}
                onChange={(event) => setForm({ ...form, city: event.target.value })}
              />
            </div>
            {formErrors.city && <p className="field__error" id={`${baseId}-city-error`}>{formErrors.city}</p>}
          </div>
          <div className="rider-fields__actions">
            <button type="button" className="btn btn--small" disabled={busy} onClick={submitAdd}>
              {busy ? t('rider.saving') : t('rider.saveContact')}
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={closeAdd}>
              {t('common.cancel')}
            </button>
          </div>
        </fieldset>
      )}

      {nameError && <p className="field__error">{nameError}</p>}
      {phoneError && <p className="field__error">{phoneError}</p>}
      {cityError && <p className="field__error">{cityError}</p>}
    </div>
  );
}
