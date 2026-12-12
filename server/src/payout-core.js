import { config } from './config.js';
import { query } from './db.js';

// Columns added to employee_payouts after it was created (Batch 1
// override_reason, Batch 5 method/reference/void). Probe once via
// information_schema (the setup.js columnsOf pattern) so reads still work
// on databases that have not run the migration yet.
const PAYOUT_COLUMNS = ['override_reason', 'payment_method', 'payment_reference', 'voided_at', 'void_reason'];

let probe = null;
export function payoutColumns() {
  if (!probe) {
    probe = (async () => {
      const rows = await query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'employee_payouts'
           AND COLUMN_NAME IN (${PAYOUT_COLUMNS.map(() => '?').join(', ')})`,
        [config.db.database, ...PAYOUT_COLUMNS]
      );
      return new Set(rows.map((row) => row.name));
    })().catch((error) => {
      probe = null;
      throw error;
    });
  }
  return probe;
}

// Platform commission (AUD-037): PLATFORM_COMMISSION_PERCENT env, default 0
// (no deduction, preserving pre-commission behaviour). Read per call so the
// value can change without a restart. Invalid or out-of-range values fall
// back to 0; values above 100 clamp to 100.
export function platformCommissionPercent(env = process.env) {
  const raw = Number(env.PLATFORM_COMMISSION_PERCENT ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(raw, 100);
}

// Commission in whole rupees: round(price * pct / 100).
export function commissionFor(priceAmount, percent = platformCommissionPercent()) {
  const price = Number(priceAmount) || 0;
  return Math.round((price * percent) / 100);
}

export function driverShareFor(priceAmount, percent = platformCommissionPercent()) {
  const price = Number(priceAmount) || 0;
  return price - commissionFor(price, percent);
}
