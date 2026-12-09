import { createHash } from 'node:crypto';

export const HOURLY_PRICING = 'hourly_v1';
export const sandboxCheckoutEnabled = () => process.env.DRIVER_ASSIST_CHECKOUT === 'sandbox';

export function razorpayTestConfig() {
  const key = process.env.RAZORPAY_TEST_KEY_ID;
  const secret = process.env.RAZORPAY_TEST_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const maxAmount = Number(process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE);
  return /^rzp_test_[a-zA-Z0-9]+$/.test(key ?? '') && secret?.trim() && webhookSecret?.trim() &&
    /^\d+$/.test(process.env.RAZORPAY_TEST_MAX_AMOUNT_PAISE ?? '') &&
    Number.isSafeInteger(maxAmount) && maxAmount >= 100
    ? { key, secret, webhookSecret, maxAmount }
    : null;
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
  return {
    driverBookingSettings: { ...settings, revision },
    checkout: {
      pricingVersion: HOURLY_PRICING,
      terms: payloadDigest({ settings, vehicles, rateAmount: service.rateAmount, quantity: service.bookingQuantity }),
      methods: checkoutMethods(service.rateAmount * service.bookingQuantity.min),
      onlineMaxAmountPaise: razorpayTestConfig()?.maxAmount ?? null
    }
  };
}

export function utcDate(value) {
  return value ? value.replace(' ', 'T') + 'Z' : null;
}

export function sqlUtcDate(iso) {
  return iso.slice(0, 23).replace('T', ' ');
}
