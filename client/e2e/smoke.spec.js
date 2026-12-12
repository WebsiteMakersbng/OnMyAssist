import { expect, test } from '@playwright/test';

// Deployment smoke against a running server (production single-server in
// CI, Vite dev locally): liveness, readiness with database, and the two
// public entry pages a visitor hits first. Deeper flows (sign-in, booking,
// dispatch) are covered by the server suite against disposable databases;
// this spec only proves the deployed artifact serves and talks to its DB.
test('health endpoints report live process and database', async ({ request }) => {
  const live = await request.get('/api/health/live');
  expect(live.ok()).toBe(true);
  expect(await live.json()).toMatchObject({ status: 'ok' });

  const ready = await request.get('/api/health');
  expect(ready.ok()).toBe(true);
  expect(await ready.json()).toMatchObject({ status: 'ok', database: 'up' });
});

test('home page renders the marketing entry point', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/OnMyAssist/);
  await expect(page.getByRole('main')).toBeVisible();
});

test.describe('mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('home page fits a phone width without sideways scroll', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
  });
});

test.describe('dark colour scheme', () => {
  test.use({ colorScheme: 'dark' });

  test('home page follows the emulated dark preference', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    const dark = await page.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
    expect(dark).toBe(true);
    // The stylesheet paints the dark canvas from the media query when no
    // explicit light choice is stored, so the page background stays dark.
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const channels = background.match(/\d+/g)?.slice(0, 3).map(Number) || [];
    expect(channels).toHaveLength(3);
    expect(channels[0] + channels[1] + channels[2]).toBeLessThan(300);
  });
});
