// Reset the disposable browser-fixture database and re-seed demo accounts.
//
// Usage (local only, defaults to the dedicated test instance on port 3399
// with oma_test/oma-test, the same account docs/operations/runbook.md
// documents for the server suite):
//
//   node client/e2e/fixtures/reset-fixture.mjs
//
// It drops and recreates one database named onmyassist_e2e_fixture (the
// name guard refuses anything else) and then runs the normal
// `db:setup` path with DEMO_SEED=true, so customer/employee/admin exist
// with their seeded passwords and mustChangePassword set. Add synthetic
// rates for the structured Driver Assist checkout exercised by CI.
//
// After it finishes, run the production build and the suite against the
// fixture database, for example:
//
//   npm run build
//   DB_HOST=127.0.0.1 DB_PORT=3399 DB_USER=oma_test DB_PASSWORD=oma-test \
//   DB_NAME=onmyassist_e2e_fixture NODE_ENV=production PORT=4421 \
//   CORS_ORIGIN=http://127.0.0.1:4421 \
//   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4421 PLAYWRIGHT_WEB_SERVER=1 \
//   npm run test:e2e --workspace client
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { driverBookingSettingsFromRow, DRIVER_ASSIST_SLUG } from '../../../server/src/driver-booking.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..', '..');

const fixture = {
  host: process.env.OMA_E2E_DB_HOST || '127.0.0.1',
  port: Number(process.env.OMA_E2E_DB_PORT || 3399),
  user: process.env.OMA_E2E_DB_USER || 'oma_test',
  // ?? keeps an explicitly empty password for passwordless local instances.
  password: process.env.OMA_E2E_DB_PASSWORD ?? 'oma-test',
  database: process.env.OMA_E2E_DB_NAME || 'onmyassist_e2e_fixture'
};

if (!/^onmyassist_e2e_(fixture|ci)$/.test(fixture.database)) {
  console.error(`Refusing to reset "${fixture.database}": use onmyassist_e2e_fixture or onmyassist_e2e_ci.`);
  process.exit(1);
}

const admin = await mysql.createConnection({
  host: fixture.host,
  port: fixture.port,
  user: fixture.user,
  password: fixture.password
});
try {
  await admin.query(`DROP DATABASE IF EXISTS \`${fixture.database}\``);
  console.log(`Dropped fixture database "${fixture.database}"`);
} finally {
  await admin.end();
}

const result = spawnSync(process.execPath, [path.join(repoRoot, 'server', 'scripts', 'setup.js')], {
  cwd: repoRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    DB_HOST: fixture.host,
    DB_PORT: String(fixture.port),
    DB_USER: fixture.user,
    DB_PASSWORD: fixture.password,
    DB_NAME: fixture.database,
    NODE_ENV: 'development',
    DEMO_SEED: 'true'
  }
});
if (result.status !== 0) process.exit(result.status ?? 1);
const db = await mysql.createConnection(fixture);
try {
  const [[service]] = await db.execute('SELECT * FROM services WHERE slug = ?', [DRIVER_ASSIST_SLUG]);
  const { revision, ...settings } = structuredClone(driverBookingSettingsFromRow(service, true));
  settings.tripArea.choices.forEach((choice, index) => {
    choice.description = `${choice.label} fixture rate`;
    choice.ratePerKmPaise = 1200 + 100 * index;
  });
  await db.execute('UPDATE services SET driver_booking_settings = ? WHERE id = ?', [JSON.stringify(settings), service.id]);
} finally {
  await db.end();
}
console.log(`Fixture database "${fixture.database}" seeded with demo accounts.`);
