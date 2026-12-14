// PIN-code pickup coverage (spec 0019): the signed postal proof a
// reverse lookup issues for a confirmed point, plus the readiness
// probe booking check and submission share. The receipt binds the
// service, the exact coordinates, the verified code (or null), and a
// 30 minute expiry; the server derives the code only from it, never
// from a client-supplied code.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { query } from './db.js';
import { driverBookingMode, driverBookingSettingsFromRow } from './driver-booking.js';
import { hasPickupCoverageColumns } from './pickup-coverage.js';
import { isValidPostalCode } from '../../shared/pickup-area.mjs';

export { isValidPostalCode };

export const pinCodeCoverageEnabled = () => config.pinCodeCoverageEnabled === true;

const PROOF_VERSION = 1;
const PROOF_TTL_MS = 30 * 60 * 1000;

// The signing secret is a shared base64 value decoding to at least 32
// bytes. Anything else leaves PIN mode not ready (no proof issued).
export function postalProofKey() {
  const raw = String(config.pickupPostalProofSecret || '').trim();
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  let decoded;
  try {
    decoded = Buffer.from(raw, 'base64');
  } catch {
    return null;
  }
  return decoded.length >= 32 ? decoded : null;
}

export function validPostalPoint(pin) {
  return Boolean(pin) && Number.isFinite(pin.lat) && Math.abs(pin.lat) <= 90 &&
    Number.isFinite(pin.lng) && Math.abs(pin.lng) <= 180;
}

const base64url = (text) => Buffer.from(text, 'utf8').toString('base64url');
const sign = (key, text) => createHmac('sha256', key).update(text).digest('base64url');

// The signed payload is a JSON array: version, service id, latitude,
// longitude, code or null, expiry (epoch seconds). Coordinates ride
// as the finite numbers from the lookup, without rounding.
export function signPostalProof({ serviceId, lat, lng }, postalCode, key = postalProofKey(), now = Date.now()) {
  if (!key) return null;
  const code = isValidPostalCode(postalCode) ? postalCode.trim() : null;
  const payload = JSON.stringify([PROOF_VERSION, serviceId, lat, lng, code, Math.floor((now + PROOF_TTL_MS) / 1000)]);
  return `${base64url(payload)}.${sign(key, payload)}`;
}

export function verifyPostalProof(proof, { serviceId, lat, lng }, key = postalProofKey(), now = Date.now()) {
  if (!key || typeof proof !== 'string' || !proof) return { ok: false };
  const [encoded, signature, ...extra] = proof.split('.');
  if (!encoded || !signature || extra.length) return { ok: false };
  let payloadText;
  try {
    payloadText = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return { ok: false };
  }
  const expected = sign(key, payloadText);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return { ok: false };
  let data;
  try {
    data = JSON.parse(payloadText);
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(data) || data.length !== 6) return { ok: false };
  const [version, proofServiceId, proofLat, proofLng, code, expiresAt] = data;
  if (version !== PROOF_VERSION || proofServiceId !== serviceId ||
    proofLat !== lat || proofLng !== lng ||
    !Number.isInteger(expiresAt) || expiresAt * 1000 <= now) {
    return { ok: false };
  }
  if (code !== null && !isValidPostalCode(code)) return { ok: false };
  return { ok: true, postalCode: code === null ? null : code.trim() };
}

// Cached schema probe (the pickup-coverage pattern): the mapping
// table plus the area revision, PIN, coverage, and submission
// columns PIN mode writes and reads.
let postalSchemaProbe = null;
export async function hasPostalSchema() {
  if (!postalSchemaProbe) {
    postalSchemaProbe = (async () => {
      const [tables, columns] = await Promise.all([
        query(
          `SELECT TABLE_NAME AS name FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'area_postal_codes'`,
          [config.db.database]
        ),
        query(
          `SELECT TABLE_NAME AS name, COLUMN_NAME AS columnName FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = ?
             AND ((TABLE_NAME = 'areas' AND COLUMN_NAME = 'postal_coverage_revision')
               OR (TABLE_NAME = 'service_requests' AND COLUMN_NAME IN
                 ('pickup_postal_code', 'pickup_area_text', 'pickup_coverage_state', 'submission_uuid', 'submission_digest')))`,
          [config.db.database]
        )
      ]);
      const present = new Set(columns.map((row) => `${row.name}.${row.columnName}`));
      const ready = tables.length > 0 &&
        ['areas.postal_coverage_revision', 'service_requests.pickup_postal_code',
          'service_requests.pickup_area_text', 'service_requests.pickup_coverage_state', 'service_requests.submission_uuid',
          'service_requests.submission_digest'].every((name) => present.has(name));
      return ready;
    })().catch((error) => { postalSchemaProbe = null; throw error; });
  }
  try {
    return await postalSchemaProbe;
  } catch {
    return false;
  }
}

// PIN mode needs the flag, the schema, a valid signing secret, and an
// active structured Driver Assist service with map pickup enabled.
export async function pinCoverageReadyFor(serviceRow) {
  if (!serviceRow || !postalProofKey()) return false;
  if (driverBookingMode(serviceRow) !== 'structured') return false;
  if (!driverBookingSettingsFromRow(serviceRow).mapPickup?.enabled) return false;
  return (await hasPostalSchema()) && hasPickupCoverageColumns();
}
