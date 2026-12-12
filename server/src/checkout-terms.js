import { createHash } from 'node:crypto';

export const HOURLY_PRICING = 'hourly_v1';
export const sandboxCheckoutEnabled = () => process.env.DRIVER_ASSIST_CHECKOUT === 'sandbox';

// Live Razorpay keys (AUD-020) are accepted ONLY when the owner flips
// LIVE_PAYMENTS_ENABLED=true and configures the live credentials. With the
// flag off (the shipped default) live keys are ignored entirely and the
// sandbox test configuration behaves exactly as before.
export const livePaymentsEnabled = () => process.env.LIVE_PAYMENTS_ENABLED === 'true';

export function razorpayConfig() {
  if (livePaymentsEnabled()) {
    const key = process.env.RAZORPAY_LIVE_KEY_ID;
    const secret = process.env.RAZORPAY_LIVE_KEY_SECRET;
    const webhookSecret = process.env.RAZORPAY_LIVE_WEBHOOK_SECRET || process.env.RAZORPAY_WEBHOOK_SECRET;
    const maxRaw = process.env.RAZORPAY_LIVE_MAX_AMOUNT_PAISE || process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE;
    const maxAmount = Number(maxRaw);
    if (/^rzp_live_[a-zA-Z0-9]+$/.test(key ?? '') && secret?.trim() && webhookSecret?.trim() &&
      /^\d+$/.test(maxRaw ?? '') && Number.isSafeInteger(maxAmount) && maxAmount >= 100) {
      return { key, secret, webhookSecret, maxAmount, mode: 'live' };
    }
    return null;
  }
  const key = process.env.RAZORPAY_TEST_KEY_ID;
  const secret = process.env.RAZORPAY_TEST_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const maxAmount = Number(process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE);
  return /^rzp_test_[a-zA-Z0-9]+$/.test(key ?? '') && secret?.trim() && webhookSecret?.trim() &&
    /^\d+$/.test(process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE ?? '') &&
    Number.isSafeInteger(maxAmount) && maxAmount >= 100
    ? { key, secret, webhookSecret, maxAmount, mode: 'test' }
    : null;
}

// Historical name kept for every existing call site; the returned config is
// the test config unless LIVE_PAYMENTS_ENABLED=true selects the live one.
export function razorpayTestConfig() {
  return razorpayConfig();
}

export function checkoutMethods(rupees) {
  const provider = razorpayTestConfig();
  return provider && rupees * 100 >= 100 && rupees * 100 <= provider.maxAmount
    ? ['offline', 'online']
    : ['offline'];
}

export function payloadDigest(value) {
  const canonical = (item) => {
    if (Array.isArray(item)) return `[${item.map(canonical).join(',')}]`;
    if (item && typeof item === 'object') {
      return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`).join(',')}}`;
    }
    return JSON.stringify(item);
  };
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function publicCheckoutTerms(service) {
  const { revision, ...settings } = service.driverBookingSettings;
  settings.tripArea = {
    ...settings.tripArea,
    choices: settings.tripArea.choices.map(({ ratePerKmPaise, ...choice }) =>
      Object.fromEntries(Object.entries(choice).filter(([, value]) => value !== undefined)))
  };
  const { revision: vehicleRevision, ...vehicles } = service.driverVehicleOptions;
  const tripAreaTerms = { ...settings.tripArea, choices: settings.tripArea.choices.map(({ imageUrl, ...choice }) => choice) };
  return {
    driverBookingSettings: { ...settings, revision },
    checkout: {
      pricingVersion: HOURLY_PRICING,
      terms: payloadDigest({ settings: { ...settings, tripArea: tripAreaTerms }, vehicles, rateAmount: service.rateAmount, quantity: service.bookingQuantity }),
      methods: checkoutMethods(service.rateAmount * service.bookingQuantity.min),
      onlineMaxAmountPaise: razorpayTestConfig()?.maxAmount ?? null,
      // 'live' only when LIVE_PAYMENTS_ENABLED=true selected live keys;
      // 'test' for sandbox keys; null when online payment is unavailable.
      mode: razorpayTestConfig()?.mode ?? null
    }
  };
}

export function utcDate(value) {
  return value ? value.replace(' ', 'T') + 'Z' : null;
}

export function sqlUtcDate(iso) {
  return iso.slice(0, 23).replace('T', ' ');
}
