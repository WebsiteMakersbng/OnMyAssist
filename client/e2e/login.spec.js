import { expect, test } from '@playwright/test';

// AUD-053 smoke (authored, not run in Batch 10): the login page renders
// the role tabs plus both sign-in and sign-up entry points.
test('login page renders sign-in and sign-up', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('tab', { name: 'Customer' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Driver' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Admin' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign in as Customer/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign up' })).toBeVisible();
});
