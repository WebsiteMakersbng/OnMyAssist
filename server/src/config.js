import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({
  path: [fileURLToPath(new URL('../.env', import.meta.url)), '.env'],
  quiet: true
});

const required = ['DB_HOST', 'DB_USER', 'DB_NAME'];

for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}

if (process.env.NODE_ENV === 'production' && !process.env.DB_PASSWORD) {
  throw new Error('Missing required environment variable: DB_PASSWORD (required when NODE_ENV=production)');
}

const env = process.env.NODE_ENV || 'development';

export const config = {
  env,
  // Customer registration never requires a verifiedMobileToken (scope 13),
  // whatever this flag says. It is only reported back by the phone OTP
  // request/verify endpoints, which still work either way (AUD-031).
  otpEnabled: process.env.OTP_ENABLED === 'true',
  // Spec 0017: new unmatched typed pickups enter coverage review only
  // behind this switch. Default off; saved bookings keep their gates.
  pickupCoverageReviewEnabled: process.env.DRIVER_ASSIST_PICKUP_COVERAGE_REVIEW === 'true',
  // Spec 0019: PIN-code coverage for new structured Driver Assist
  // bookings. Default off; enabling also needs the signing secret,
  // the postal schema, and an active structured map-pickup service.
  pinCodeCoverageEnabled: process.env.DRIVER_ASSIST_PIN_CODE_COVERAGE === 'true',
  pickupPostalProofSecret: process.env.PICKUP_POSTAL_PROOF_SECRET || '',
  port: Number(process.env.PORT || (env === 'production' ? 3000 : 4000)),
  trustedProxies: (process.env.TRUSTED_PROXY_IPS || '').split(',').map((entry) => entry.trim()).filter(Boolean),
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5180')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    poolSize: Number(process.env.DB_POOL_SIZE || 10)
  }
};
