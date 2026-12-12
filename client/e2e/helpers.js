import { randomUUID } from 'node:crypto';
import { expect, request as playwrightRequest } from '@playwright/test';

// Shared helpers for the authenticated-role specs. Fixture accounts come
// from `npm run db:setup` with DEMO_SEED=true outside production (CI seeds
// a fresh disposable database the same way). Every seeded account starts
// flagged mustChangePassword, so the first sign-in is gated behind the
// forced password change; the rotated password below is the deterministic
// post-change secret the suite uses on every later sign-in.
export const ROLES = {
  customer: {
    username: 'customer',
    initialPassword: 'customer123',
    rotatedPassword: 'E2eCustomer1!',
    dashboardPath: '/dashboard/customer',
    dashboardHeading: 'Your bookings',
    tabName: 'Customer',
    identifierLabel: /Mobile, email, or username/,
    signInButton: 'Sign in as Customer'
  },
  employee: {
    username: 'employee',
    initialPassword: 'employee123',
    rotatedPassword: 'E2eEmployee1!',
    dashboardPath: '/dashboard/employee',
    dashboardHeading: 'Your assignments',
    tabName: 'Driver',
    identifierLabel: 'Username',
    signInButton: 'Sign in as Driver'
  },
  admin: {
    username: 'admin',
    initialPassword: 'admin123',
    rotatedPassword: 'E2eAdmin1!',
    dashboardPath: '/dashboard/admin',
    dashboardHeading: 'Operations overview',
    tabName: 'Admin',
    identifierLabel: 'Username',
    signInButton: 'Sign in as Admin'
  }
};

const forcedHeading = (page) =>
  page.getByRole('heading', { name: 'Change your password to continue' });

async function fillSignIn(page, role, password) {
  const account = ROLES[role];
  await page.goto(`/login?role=${role}`);
  await page.getByRole('tab', { name: account.tabName }).click();
  await page.getByLabel(account.identifierLabel, { exact: account.identifierLabel === 'Username' })
    .fill(account.username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: account.signInButton }).click();
}

// After a sign-in submit the page settles into exactly one of: dashboard,
// forced password change, or a visible login error. Poll the app's own
// landmarks instead of sleeping.
async function signInOutcome(page, role) {
  const account = ROLES[role];
  let outcome = 'pending';
  await expect.poll(async () => {
    if (await page.getByRole('heading', { name: account.dashboardHeading }).isVisible().catch(() => false)) {
      outcome = 'dashboard';
    } else if (await forcedHeading(page).isVisible().catch(() => false)) {
      outcome = 'forced';
    } else if (await page.getByRole('alert').first().isVisible().catch(() => false)) {
      outcome = 'alert';
    } else {
      outcome = 'pending';
    }
    return outcome;
  }, { timeout: 15_000 }).not.toBe('pending');
  return outcome;
}

export async function completeForcedChange(page, role) {
  const account = ROLES[role];
  await expect(forcedHeading(page)).toBeVisible();
  await page.getByLabel('Current password', { exact: true }).fill(account.initialPassword);
  await page.getByLabel('New password', { exact: true }).fill(account.rotatedPassword);
  await page.getByLabel('Confirm new password', { exact: true }).fill(account.rotatedPassword);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: account.dashboardHeading })).toBeVisible({ timeout: 15_000 });
}

// Sign in through the real login form, completing the forced password
// change when the fixture account still carries the seeded password.
// On a reused fixture database the seeded password is already rotated,
// so the login error falls back to the rotated password.
export async function signInThroughUi(page, role) {
  const account = ROLES[role];
  await fillSignIn(page, role, account.initialPassword);
  const outcome = await signInOutcome(page, role);
  if (outcome === 'forced') {
    await completeForcedChange(page, role);
    return 'rotated';
  }
  if (outcome === 'alert') {
    await fillSignIn(page, role, account.rotatedPassword);
    const retry = await signInOutcome(page, role);
    if (retry === 'forced') await completeForcedChange(page, role);
    else expect(retry, `${role} sign-in with rotated password`).toBe('dashboard');
    return 'already-rotated';
  }
  return 'signed-in';
}

export function baseURL() {
  return process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5180';
}

// API-side session for fixture setup (creating the booking the UI journey
// then drives). Mirrors the UI contract: seeded password first, forced
// rotation via the API when still flagged, rotated password afterwards.
export async function apiSession(role) {
  const account = ROLES[role];
  const context = await playwrightRequest.newContext({ baseURL: baseURL() });
  const loginBody = role === 'customer'
    ? { role, identifier: account.username }
    : { role, username: account.username };
  let response = await context.post('/api/auth/login', {
    data: { ...loginBody, password: account.initialPassword }
  });
  if (!response.ok()) {
    response = await context.post('/api/auth/login', {
      data: { ...loginBody, password: account.rotatedPassword }
    });
  }
  expect(response.ok(), `${role} API login`).toBe(true);
  let session = await response.json();
  if (session.user?.mustChangePassword) {
    const changed = await context.post('/api/auth/change-password', {
      headers: { Authorization: `Bearer ${session.token}` },
      data: { currentPassword: account.initialPassword, newPassword: account.rotatedPassword }
    });
    expect(changed.ok(), `${role} API password change`).toBe(true);
    session = await changed.json();
  }
  return { context, token: session.token, user: session.user };
}

function futureDate(daysAhead = 2) {
  const date = new Date(Date.now() + daysAhead * 86_400_000);
  return date.toISOString().slice(0, 10);
}

function fixtureAnswer(field) {
  if (field.type === 'location') return { lat: 17.44, lng: 78.38 };
  if (field.type === 'date') return futureDate(2);
  if (field.type === 'time') return '10:00';
  if (field.type === 'phone') return '+91 90000 11111';
  if (field.type === 'select') return field.options?.[0] || 'Manual';
  if (field.type === 'number') return '2';
  return `E2E fixture ${field.label}`;
}

// Create one bookable Driver Assist request as the customer through the
// public API shapes the client itself uses (service payload, vehicle
// terms, reviewed quote for the structured mode). Returns the request
// reference the dispatch journey then tracks through the three UIs.
export async function createBookingViaApi({ token, user }) {
  const context = await playwrightRequest.newContext({ baseURL: baseURL() });
  try {
    const headers = { Authorization: `Bearer ${token}`, 'X-Booking-Customer-Id': String(user.id) };
    const servicesResponse = await context.get('/api/services');
    expect(servicesResponse.ok()).toBe(true);
    const { services } = await servicesResponse.json();
    const areasResponse = await context.get('/api/areas');
    expect(areasResponse.ok()).toBe(true);
    const areas = (await areasResponse.json()).areas || [];
    const areaId = areas[0]?.id;
    expect(areaId, 'a seeded service area').toBeTruthy();
    const service = services.find((entry) => entry.slug === 'driver-assist') || services[0];
    expect(service, 'a bookable service fixture').toBeTruthy();

    const vehicleOptions = service.driverVehicleOptions || {};
    const vehicle = {
      revision: vehicleOptions.revision,
      carTypeId: vehicleOptions.carTypes?.[0]?.id || 'sedan',
      transmissionId: vehicleOptions.transmissions?.[0]?.id || 'manual',
      reviewedRateAmount: service.rateAmount
    };

    let payload;
    if (service.driverBookingMode === 'structured') {
      const settings = service.driverBookingSettings;
      payload = {
        serviceId: service.id,
        areaId,
        quantity: 2,
        answers: {},
        selfPhone: '9000012345',
        vehicle,
        driverBooking: {
          revision: settings.revision,
          choices: {
            timing: settings.timing?.defaultId || 'pickup_now',
            tripType: settings.tripType?.defaultId || 'one_way',
            rider: settings.rider?.defaultId || 'for_me',
            tripArea: settings.tripArea?.defaultId || 'in_city',
            driverPreference: settings.driverPreference?.defaultId || 'on_demand'
          },
          trip: { pickupAddress: 'E2E fixture pickup', destination: 'E2E fixture destination' }
        },
        ...(service.checkout && {
          pricingVersion: service.checkout.pricingVersion,
          checkoutTerms: service.checkout.terms,
          paymentMethod: 'offline'
        })
      };
      const check = await context.post('/api/booking/check', { headers, data: payload });
      const checked = await check.json();
      expect(check.ok(), `structured booking check: ${JSON.stringify(checked)}`).toBe(true);
      payload = {
        ...payload, quote: checked.quote, submissionId: randomUUID(),
        ...(checked.ratePerKmPaise != null && { ratePerKmPaise: checked.ratePerKmPaise })
      };
    } else {
      const answers = {};
      for (const field of service.formFields || []) answers[field.key] = fixtureAnswer(field);
      payload = { serviceId: service.id, areaId, answers, vehicle };
    }

    const created = await context.post('/api/customer/requests', {
      headers,
      data: payload
    });
    const body = await created.json().catch(() => ({}));
    expect(created.status(), `booking create: ${JSON.stringify(body).slice(0, 300)}`).toBe(201);
    expect(body.request?.reference).toMatch(/^REQ-\d+$/);
    return body.request;
  } finally {
    await context.dispose();
  }
}
