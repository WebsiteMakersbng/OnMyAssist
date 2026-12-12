import {localizedLabels, t, localeBcp47 } from './i18n.js';
export const DRIVER_BOOKING_GROUP_LABELS = localizedLabels(['timing', 'tripType', 'rider', 'tripArea', 'driverPreference'], 'choiceGroup');

export const formatDistanceRate = (paise) => `${new Intl.NumberFormat(localeBcp47(), {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2
}).format(paise / 100)} ${t('driverBooking.perKm')}`;

export const formatTripDateTime = (instant) => new Date(instant).toLocaleString(localeBcp47(), {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
});

export const VEHICLE_LABELS = localizedLabels(['carType', 'transmission'], 'vehicleLabel');
