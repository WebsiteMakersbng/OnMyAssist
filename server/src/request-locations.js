// Live trip location sharing (AUD-051 remainder). One latest ping per
// booking, written only by the assigned driver while the job is active
// (accepted/in-progress, the same window as the trip OTP) and read only
// by the booking owner in that same window. The table arrives through
// the setup.js migration; until it runs, the cached information_schema
// probe reports it missing so writes degrade to 503 and customer lists
// simply carry driverLocation: null (the Batch 8/9 probe pattern).
import { config } from './config.js';
import { query } from './db.js';

export const LOCATION_SHARING_STATUSES = ['accepted', 'in_progress'];

let probe = null;
export function hasRequestLocationsTable() {
  if (!probe) {
    probe = (async () => {
      const rows = await query(
        `SELECT TABLE_NAME AS name FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'request_locations'`,
        [config.db.database]
      );
      return rows.length > 0;
    })().catch((error) => {
      probe = null;
      throw error;
    });
  }
  return probe;
}

function coordinate(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return NaN;
}

export function validateLocationBody(body) {
  const errors = {};
  const lat = coordinate(body?.lat);
  const lng = coordinate(body?.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.lat = 'Send a latitude between -90 and 90.';
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.lng = 'Send a longitude between -180 and 180.';
  }
  let accuracyM = null;
  if (body?.accuracyM !== undefined && body?.accuracyM !== null && body?.accuracyM !== '') {
    accuracyM = coordinate(body.accuracyM);
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 100000) {
      errors.accuracyM = 'Send an accuracy between 0 and 100000 metres.';
    }
  }
  return { errors, values: { lat, lng, accuracyM } };
}

export function locationFromRow(row) {
  if (!row) return null;
  return {
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracyM: row.accuracy_m == null ? null : Number(row.accuracy_m),
    sharedAt: new Date(Number(row.shared_at_seconds) * 1000).toISOString()
  };
}
