import { createApp } from './app.js';
import { startPaymentSweep } from './driver-payments.js';
import { startNotificationWorker } from './notifications.js';
import { config } from './config.js';
import { checkDatabase, pool } from './db.js';

const app = createApp();
const stopPaymentSweep = startPaymentSweep();
const stopNotificationWorker = startNotificationWorker();

const server = app.listen(config.port, () => {
  console.log(`OnMyAssist API on http://localhost:${config.port}`);
});

checkDatabase()
  .then(() => console.log(`Connected to MySQL "${config.db.database}"`))
  .catch((error) => {
    console.error(`MySQL connection failed: ${error.message}`);
    console.error('Run "npm run db:setup" and check server/.env');
  });

function shutdown(signal) {
  console.log(`${signal} received, closing server`);
  stopPaymentSweep();
  stopNotificationWorker();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
