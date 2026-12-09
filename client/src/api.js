export async function api(path, options = {}) {
  const { token, headers, ...rest } = options;
  const response = await fetch(`/api${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    }
  });

  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('The server returned an unreadable response.');
    }
  }

  if (!response.ok) {
    const error = new Error(data?.error || 'Something went wrong.');
    error.code = data?.code;
    error.details = data?.details || null;
    error.status = response.status;
    error.driverBookingSettings = data?.driverBookingSettings;
    error.quote = data?.quote;
    error.ratePerKmPaise = data?.ratePerKmPaise;
    if (data?.paymentStatus) error.payment = data;
    if (data?.request) error.request = data.request;
    throw error;
  }

  return data;
}

export function formatRate(amount) {
  return `₹${Number(amount).toLocaleString('en-IN')}`;
}

// 90 -> "1 hr 30 min", 60 -> "1 hr", 45 -> "45 min"
export function formatDuration(minutes) {
  const total = Number(minutes) || 0;
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const rest = total % 60;
  const parts = [];
  if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours) parts.push(`${hours} hr`);
  if (rest || !parts.length) parts.push(`${rest} min`);
  return parts.join(' ');
}

export function formatQuantity(quantity, unit) {
  return `${quantity} ${unit}${quantity === 1 ? '' : 's'}`;
}

export function bookingQuote({ bookingQuantity, rateUnit, rateAmount, durationMinutes }, rawQuantity) {
  const quantity = bookingQuantity ? Number(rawQuantity) : 1;
  if (bookingQuantity && (
    !Number.isInteger(quantity) || quantity < bookingQuantity.min || quantity > bookingQuantity.max
  )) return null;
  return {
    rateUnit,
    rateAmount,
    quantity,
    priceAmount: rateAmount * quantity,
    durationMinutes: bookingQuantity ? bookingQuantity.minutesPerUnit * quantity : durationMinutes
  };
}

export const FIELD_TYPES = [
  { id: 'text', label: 'Short text' },
  { id: 'textarea', label: 'Long text' },
  { id: 'number', label: 'Number' },
  { id: 'phone', label: 'Phone' },
  { id: 'email', label: 'Email' },
  { id: 'date', label: 'Date' },
  { id: 'time', label: 'Time' },
  { id: 'select', label: 'Choice list' },
  { id: 'location', label: 'Geolocation' }
];
