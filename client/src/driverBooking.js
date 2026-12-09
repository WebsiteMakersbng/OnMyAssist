export const DRIVER_BOOKING_GROUP_LABELS = {
  timing: 'Timing',
  tripType: 'Trip type',
  rider: 'Rider',
  tripArea: 'Trip category',
  driverPreference: 'Driver preference'
};

export const formatDistanceRate = (paise) => `${new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2
}).format(paise / 100)} per km`;

export const formatTripDateTime = (instant) => new Date(instant).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
});

export const VEHICLE_LABELS = { carType: 'Car type', transmission: 'Transmission' };
