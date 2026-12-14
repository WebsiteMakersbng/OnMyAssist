// Pickup coverage review (spec 0017): typed areas that do not uniquely
// match the catalog wait for a staff decision before any dispatch path
// can see them. Approval opens the booking to eligible drivers across
// all areas; decline closes it through the cancellation flow.
import { config } from './config.js';
import { query } from './db.js';

export const pickupCoverageReviewEnabled = () => config.pickupCoverageReviewEnabled === true;

function cachedProbe(setup) {
  let probe = null;
  return () => {
    if (!probe) probe = setup().catch((error) => { probe = null; throw error; });
    return probe;
  };
}

const columnsProbe = cachedProbe(async () => {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'service_requests'
       AND COLUMN_NAME IN ('pickup_area_text', 'pickup_coverage_state')`,
    [config.db.database]
  );
  return new Set(rows.map((row) => row.name));
});

// Both columns ride together (setup adds them as one migration). On an
// unmigrated database every booking reads as ordinary routing.
export async function hasPickupCoverageColumns() {
  try {
    const columns = await columnsProbe();
    return columns.has('pickup_area_text') && columns.has('pickup_coverage_state');
  } catch {
    return false;
  }
}

export const coverageStateOf = (booking) => booking?.pickup_coverage_state ?? null;
export const isApprovedException = (booking) => coverageStateOf(booking) === 'approved';
// Pending waits for staff; declined stays closed to every dispatch path.
export const coverageBlocksDispatch = (booking) =>
  ['pending', 'declined'].includes(coverageStateOf(booking));
