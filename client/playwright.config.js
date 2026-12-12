// AUD-053 smoke config. Browsers are intentionally NOT downloaded in
// Batch 10 (RAM/disk): run `npx playwright install chromium` locally,
// start the dev server (`npm run dev`), then `npm run test:e2e`.
//
// CI (and disposable local runs) set PLAYWRIGHT_WEB_SERVER=1, which makes
// Playwright start the production single-server itself (Express serving
// client/dist on PLAYWRIGHT_BASE_URL) against whatever DB_* env points at.
// Without it the config keeps the original manual flow: no server is
// started and baseURL defaults to the Vite dev server on 5180.
import { defineConfig } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5180';
const startServer = process.env.PLAYWRIGHT_WEB_SERVER === '1';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL
  },
  ...(startServer
    ? {
        webServer: {
          command: 'node ../server/src/index.js',
          url: `${baseURL}/api/health/live`,
          reuseExistingServer: false,
          timeout: 120_000
        }
      }
    : {})
});
