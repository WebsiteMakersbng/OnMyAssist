// Batch 8 (AUD-011/052): weekly availability windows, offerability, and
// the trip completion OTP. All reads probe for the Batch 8 tables/columns
// and degrade gracefully on unmigrated databases: no windows table means
// the legacy online-only rule applies, and no OTP columns means bookings
// complete without a code exactly as before.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { sqlDateTime } from './auth.js';
import { config } from './config.js';
import { query } from './db.js';

function cachedProbe(setup) {
  let probe = null;
  return () => {
    if (!probe) {
      probe = setup().catch((error) => { probe = null; throw error; });
    }
    return probe;
  };
}

export const hasAvailabilityWindowsTable = cachedProbe(async () => {
  const rows = await query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'employee_availability_windows'`,
    [config.db.database]
  );
  return Number(rows[0].n) > 0;
});

export const hasPushSubscriptionsTable = cachedProbe(async () => {
  const rows = await query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'push_subscriptions'`,
    [config.db.database]
  );
  return Number(rows[0].n) > 0;
});

const requestColumnsProbe = cachedProbe(async () => {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'service_requests'
       AND COLUMN_NAME IN ('trip_otp_hash', 'trip_otp_code', 'trip_otp_expires_at')`,
    [config.db.database]
  );
  return new Set(rows.map((row) => row.name));
});

export async function hasTripOtpColumns() {
  try {
    const columns = await requestColumnsProbe();
    return columns.has('trip_otp_hash') && columns.has('trip_otp_code');
  } catch {
    return false;
  }
}

const assignmentColumnsProbe = cachedProbe(async () => {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'request_assignments'
       AND COLUMN_NAME IN ('arrived_at', 'started_at', 'completed_at')`,
    [config.db.database]
  );
  return new Set(rows.map((row) => row.name));
});

export async function hasAssignmentColumn(column) {
  try {
    return (await assignmentColumnsProbe()).has(column);
  } catch {
    return false;
  }
}

// Hyderabad wall time (UTC+05:30, no DST) as { weekday 0=Sunday, hh:mm:ss }.
export function istNowParts(date = new Date()) {
  const shifted = new Date(date.getTime() + 19_800_000);
  return {
    weekday: shifted.getUTCDay(),
    time: shifted.toISOString().slice(11, 19),
    date: shifted.toISOString().slice(0, 10)
  };
}

function timeText(value) {
  if (value instanceof Date) return value.toISOString().slice(11, 19);
  const text = String(value ?? '');
  const match = text.match(/^(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  return `${match[1]}:${match[2]}:${match[3] ?? '00'}`;
}

export function windowFromRow(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    weekday: Number(row.weekday),
    startTime: timeText(row.start_time),
    endTime: timeText(row.end_time),
    areaId: row.area_id ?? null,
    areaName: row.area_name ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}

export async function loadAvailabilityWindows(employeeId, executor = null) {
  if (!(await hasAvailabilityWindowsTable().catch(() => false))) return null;
  const run = executor
    ? (sql, params) => executor.execute(sql, params).then(([rows]) => rows)
    : (sql, params) => query(sql, params);
  const rows = await run(
    `SELECT w.*, a.name AS area_name FROM employee_availability_windows w
     LEFT JOIN areas a ON a.id = w.area_id
     WHERE w.employee_id = ? ORDER BY w.weekday ASC, w.start_time ASC, w.id ASC`,
    [employeeId]
  );
  return rows.map(windowFromRow);
}

// A window covers `now` when the IST weekday matches, the IST time is in
// [start, end), and the area matches (null window area = every area).
// Approved pickup exceptions (spec 0017) keep the day and time rules but
// skip the window area.
export function windowCoversNow(windows, areaId, now = new Date(), ignoreWindowArea = false) {
  if (!windows?.length) return false;
  const { weekday, time } = istNowParts(now);
  return windows.some((window) => window.weekday === weekday
    && time >= window.startTime && time < window.endTime
    && (ignoreWindowArea || window.areaId == null || String(window.areaId) === String(areaId ?? '')));
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Human label for the next window starting after `now` (IST), or null when
// the driver has no windows configured at all.
export function nextOfferableLabel(windows, now = new Date()) {
  if (!windows?.length) return null;
  const { weekday, time } = istNowParts(now);
  const sorted = [...windows].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
  const upcomingToday = sorted.find((w) => w.weekday === weekday && w.startTime > time);
  const next = upcomingToday ?? sorted[0];
  const dayOffset = (next.weekday - weekday + 7) % 7;
  const when = dayOffset === 0 && !upcomingToday
    ? `next ${WEEKDAY_NAMES[next.weekday]}`
    : dayOffset === 0 ? 'today' : dayOffset === 1 ? 'tomorrow' : `on ${WEEKDAY_NAMES[next.weekday]}`;
  const area = next.areaId != null ? ` in ${next.areaName || 'your area'}` : '';
  return `Next offerable window: ${when} ${next.startTime.slice(0, 5)}–${next.endTime.slice(0, 5)}${area}`;
}

// Offerable = online for the service AND (no windows configured OR a
// window covers now for this area). `executor` is a transaction connection
// when called inside dispatch; plain queries otherwise.
export async function isOfferable(employeeId, serviceId, areaId, { executor = null, now = new Date(), ignoreWindowArea = false } = {}) {
  const run = executor
    ? (sql, params) => executor.execute(sql, params).then(([rows]) => rows)
    : (sql, params) => query(sql, params);
  const rows = await run(
    `SELECT es.is_online FROM employee_services es JOIN services s ON s.id = es.service_id
     WHERE es.employee_id = ? AND es.service_id = ? AND s.is_active = 1`,
    [employeeId, serviceId]
  );
  if (!rows[0]?.is_online) return false;
  const windows = await loadAvailabilityWindows(employeeId, executor).catch(() => null);
  if (!windows || windows.length === 0) return true;
  return windowCoversNow(windows, areaId, now, ignoreWindowArea);
}

// --- Trip OTP (AUD-052) ---

export function generateTripOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashTripOtp(code) {
  return createHash('sha256').update(String(code)).digest('hex');
}

export function tripOtpMatches(code, storedHash) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !storedHash) return false;
  const candidate = Buffer.from(hashTripOtp(code), 'hex');
  const expected = Buffer.from(String(storedHash), 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

// Expiry: the scheduled pickup plus a 6-hour grace, and never sooner than
// 6 hours from acceptance (legacy bookings without a schedule).
export function tripOtpExpiry(snapshot, now = new Date()) {
  const scheduleMs = snapshotScheduleMs(snapshot);
  const graceEnd = Number.isFinite(scheduleMs) ? scheduleMs + 6 * 3_600_000 : 0;
  const acceptEnd = now.getTime() + 6 * 3_600_000;
  return sqlDateTime(new Date(Math.max(graceEnd, acceptEnd)));
}

function snapshotOf(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

export function snapshotScheduleMs(snapshot) {
  const at = snapshotOf(snapshot)?.trip?.scheduleAt;
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// Time gates (AUD-052): start opens 60 minutes before the scheduled
// pickup, completion 30 minutes before. No schedule means no gate.
export function startGateMs(snapshot) {
  const ms = snapshotScheduleMs(snapshot);
  return ms == null ? null : ms - 60 * 60_000;
}

export function completeGateMs(snapshot) {
  const ms = snapshotScheduleMs(snapshot);
  return ms == null ? null : ms - 30 * 60_000;
}
