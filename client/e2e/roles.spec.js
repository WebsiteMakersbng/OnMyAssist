import { expect, test } from '@playwright/test';
import {
  ROLES,
  apiSession,
  completeForcedChange,
  createBookingViaApi,
  signInThroughUi
} from './helpers.js';

// Authenticated role coverage against a disposable DEMO_SEED fixture
// database (see fixtures/reset-fixture.mjs locally; CI seeds its own).
// The block is serial because the dispatch journey is one ordered story:
// the employee must be online before admin can offer the job, and the
// forced password changes are one-time per fixture database. Re-running
// against an already-rotated fixture still passes: signInThroughUi falls
// back to the rotated password, and the forced-change test then proves
// the rotation by rejecting the seeded password.
test.describe.configure({ mode: 'serial' });

test('customer first sign-in is gated by the required password change', async ({ page }) => {
  test.setTimeout(60_000);
  const account = ROLES.customer;
  await page.goto('/login?role=customer');
  await page.getByLabel(account.identifierLabel).fill(account.username);
  await page.getByLabel('Password', { exact: true }).fill(account.initialPassword);
  await page.getByRole('button', { name: account.signInButton }).click();

  const expectOutcome = async () => {
    let outcome = 'pending';
    await expect.poll(async () => {
      if (await page.getByRole('heading', { name: 'Change your password to continue' }).isVisible().catch(() => false)) outcome = 'forced';
      else if (await page.getByRole('heading', { name: account.dashboardHeading }).isVisible().catch(() => false)) outcome = 'dashboard';
      else if (await page.getByRole('alert').first().isVisible().catch(() => false)) outcome = 'alert';
      else outcome = 'pending';
      return outcome;
    }, { timeout: 15_000 }).not.toBe('pending');
    return outcome;
  };

  if ((await expectOutcome()) === 'forced') {
    // Fresh fixture: the dashboard stays unreachable until the seeded
    // password is rotated, and the old password stops working after.
    await completeForcedChange(page, 'customer');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.goto('/login?role=customer');
    await page.getByLabel(account.identifierLabel).fill(account.username);
    await page.getByLabel('Password', { exact: true }).fill(account.initialPassword);
    await page.getByRole('button', { name: account.signInButton }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  } else {
    // Reused fixture: rotation already happened in an earlier run. Prove
    // the seeded password is rejected and the rotated one signs in.
    await page.getByLabel(account.identifierLabel).fill(account.username);
    await page.getByLabel('Password', { exact: true }).fill(account.rotatedPassword);
    await page.getByRole('button', { name: account.signInButton }).click();
    await expect(page.getByRole('heading', { name: account.dashboardHeading })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Change your password to continue' })).toHaveCount(0);
  }
});

test('employee signs in and goes online for Driver Assist', async ({ page }) => {
  test.setTimeout(60_000);
  await signInThroughUi(page, 'employee');
  await expect(page).toHaveURL(/\/dashboard\/employee/);

  await page.goto('/dashboard/employee/availability');
  const row = page.locator('li.availability-row', { hasText: 'Driver Assist' });
  await expect(row).toBeVisible();
  const goOnline = row.getByRole('button', { name: /Go online for Driver Assist/ });
  if (await goOnline.isVisible().catch(() => false)) {
    await goOnline.click();
  }
  await expect(row.getByText('Online', { exact: true })).toBeVisible();
});

test('admin signs in and reaches the operations overview', async ({ page }) => {
  test.setTimeout(60_000);
  await signInThroughUi(page, 'admin');
  await expect(page.getByRole('heading', { name: ROLES.admin.dashboardHeading })).toBeVisible();
  await expect(page.getByRole('link', { name: /Request queue/ }).first()).toBeVisible();
});

test('booking journey: customer books, admin assigns, employee accepts', async ({ browser }) => {
  test.setTimeout(180_000);

  // Fixture booking through the API the client uses, as the customer.
  const customerSession = await apiSession('customer');
  let created;
  try {
    created = await createBookingViaApi(customerSession);
  } finally {
    await customerSession.context.dispose();
  }
  const reference = created.reference;

  // Customer sees the new booking under Current bookings.
  const customerPage = await browser.newPage();
  try {
    await signInThroughUi(customerPage, 'customer');
    await customerPage.goto('/dashboard/customer/current');
    await expect(customerPage.getByText(reference).first()).toBeVisible();
  } finally {
    await customerPage.close();
  }

  // Admin assigns the booking to the demo employee from the request queue.
  const adminPage = await browser.newPage();
  try {
    await signInThroughUi(adminPage, 'admin');
    await adminPage.goto('/dashboard/admin/requests');
    const row = adminPage.locator('li.dispatch-row', { hasText: reference });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Assign driver' }).click();
    const dialog = adminPage.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const option = dialog.locator('label', { hasText: 'Demo Employee' });
    await expect(option).toBeVisible({ timeout: 30_000 });
    await option.click();
    await dialog.getByRole('button', { name: 'Assign booking' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(adminPage.locator('li.dispatch-row', { hasText: reference }))
      .toContainText('Demo Employee');
  } finally {
    await adminPage.close();
  }

  // Employee accepts the offer; it then appears under Current jobs.
  const employeePage = await browser.newPage();
  try {
    await signInThroughUi(employeePage, 'employee');
    await employeePage.goto('/dashboard/employee/offers');
    const offer = employeePage.locator('li.job', { hasText: reference });
    await expect(offer).toBeVisible({ timeout: 60_000 });
    await offer.getByRole('button', { name: 'Accept job' }).click();
    await employeePage.goto('/dashboard/employee/current');
    await expect(employeePage.locator('li.job, li', { hasText: reference }).first()).toBeVisible({ timeout: 30_000 });
  } finally {
    await employeePage.close();
  }
});

test('dashboard language switch renders one non-English locale', async ({ page }) => {
  test.setTimeout(60_000);
  await signInThroughUi(page, 'customer');
  await page.getByLabel('Language').selectOption('te');
  // Telugu nav label for Current bookings in the sidebar.
  await expect(page.getByRole('link', { name: 'ప్రస్తుత బుకింగ్‌లు' }).first()).toBeVisible();
});
