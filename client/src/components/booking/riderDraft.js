import {
  isBookingPhone,
  normalizeRiderCity,
  normalizeRiderName,
  normalizeRiderPhone,
  RIDER_CITY_ERROR,
  RIDER_NAME_ERROR
} from '../../../../shared/driver-trip.mjs';
import { INDIAN_MOBILE_ERROR, isIndianMobile } from '../../../../shared/account.mjs';
import { t } from '../../i18n.js';

export const RIDER_SELF = 'self';
export const RIDER_CONTACT = 'contact';
export const ADD_CONTACT = '__add_contact__';

const STRUCTURED_KINDS = { for_me: RIDER_SELF, add_contact: RIDER_CONTACT };

const BASIC_CHOICES = [
  { kind: RIDER_SELF, get label() { return t('review.forMe'); } },
  { kind: RIDER_CONTACT, get label() { return t('rider.aContact'); } }
];

const phoneError = () => t('rider.phoneInvalid');

export function riderChoices(service) {
  if (service?.driverBookingMode !== 'structured') return BASIC_CHOICES;
  const configured = service.driverBookingSettings?.rider?.choices ?? [];
  const mapped = configured
    .filter(({ id }) => STRUCTURED_KINDS[id])
    .map(({ id, label }) => ({
      kind: STRUCTURED_KINDS[id],
      label: typeof label === 'string' && label.trim() ? label.trim() : (id === 'for_me' ? t('review.forMe') : t('rider.aContact'))
    }));
  return mapped.length ? mapped : BASIC_CHOICES;
}

export function defaultRider(service) {
  const choices = riderChoices(service);
  const preferred = service?.driverBookingMode === 'structured'
    ? STRUCTURED_KINDS[service.driverBookingSettings?.rider?.defaultId]
    : RIDER_SELF;
  const kind = choices.some((choice) => choice.kind === preferred) ? preferred : choices[0]?.kind;
  return { kind: kind || RIDER_SELF, contactId: null, copy: null, detached: false };
}

// A saved rider whose kind is no longer offered falls back to the first allowed choice.
export function resolveRider(saved, service) {
  const allowed = riderChoices(service);
  if (!saved) return defaultRider(service);
  if (allowed.some(({ kind }) => kind === saved.kind)) return saved;
  return defaultRider(service);
}

export function riderChoiceId(kind) {
  return kind === RIDER_CONTACT ? 'add_contact' : 'for_me';
}

export function contactToRider(contact) {
  return {
    kind: RIDER_CONTACT,
    contactId: contact.id,
    copy: { name: contact.name, phone: contact.phone, city: contact.city },
    detached: false
  };
}

export function detachRider(rider) {
  return { ...rider, contactId: null, detached: true };
}

export function clearRiderContact() {
  return { kind: RIDER_CONTACT, contactId: null, copy: null, detached: false };
}

// The structured snapshot carries the rider inside the trip; self clears it so a
// previous contact copy is never sent for the booker.
export function withRider(driver, rider, { confirm = false } = {}) {
  if (!driver) return driver;
  const choices = { ...driver.choices, rider: riderChoiceId(rider?.kind) };
  const trip = { ...driver.trip };
  if (rider?.kind === RIDER_CONTACT) {
    if (rider.copy) trip.riderContact = { ...rider.copy };
    else delete trip.riderContact;
  } else {
    delete trip.riderContact;
  }
  return {
    ...driver,
    choices,
    trip,
    pending: confirm ? (driver.pending ?? []).filter((key) => key !== 'rider') : driver.pending
  };
}

export function validateRider(rider, { structured = false, accountPhone, selfPhone } = {}) {
  if (!rider) return {};
  if (rider.kind === RIDER_SELF) {
    // Stored account numbers keep working; a typed self phone must be an
    // Indian mobile, mirroring the server rule (AUD-031).
    if (normalizeRiderPhone(accountPhone) || isIndianMobile(selfPhone)) return {};
    return { selfPhone: INDIAN_MOBILE_ERROR };
  }
  if (rider.kind !== RIDER_CONTACT) return {};
  const prefix = structured ? 'driverBooking.trip.riderContact.' : 'rider.';
  const errors = {};
  if (!normalizeRiderName(rider.copy?.name)) errors[`${prefix}name`] = RIDER_NAME_ERROR;
  if (!isBookingPhone(rider.copy?.phone ?? '')) errors[`${prefix}phone`] = phoneError();
  if (!normalizeRiderCity(rider.copy?.city)) errors[`${prefix}city`] = RIDER_CITY_ERROR;
  return errors;
}

export function validateContactForm(values) {
  const errors = {};
  if (!normalizeRiderName(values.name)) errors.name = RIDER_NAME_ERROR;
  if (!isBookingPhone(String(values.phone ?? '').trim())) errors.phone = phoneError();
  if (!normalizeRiderCity(values.city)) errors.city = RIDER_CITY_ERROR;
  return errors;
}

export function basicRiderPayload(rider) {
  if (rider?.kind !== RIDER_CONTACT) return { kind: 'self' };
  return {
    kind: 'contact',
    name: rider.copy?.name ?? '',
    phone: rider.copy?.phone ?? '',
    city: rider.copy?.city ?? ''
  };
}

