import { describe, expect, it } from 'vitest';
import {
  buildOutcomeDonutData, flattenAssignments, locationFixMovedMeters, outcomeOf, shouldShareLocationFix
} from './employeeUtils.js';

// AUD-053 durable coverage for the stable employee helpers.
const item = (group, status, requestStatus) => ({
  group,
  status,
  request: { status: requestStatus }
});

describe('employeeUtils', () => {
  it('outcomeOf maps groups and statuses like the server grouping', () => {
    expect(outcomeOf(item('pending', 'pending', 'assigned'))).toBe('offers');
    expect(outcomeOf(item('active', 'accepted', 'accepted'))).toBe('accepted');
    expect(outcomeOf(item('active', 'accepted', 'in_progress'))).toBe('in_progress');
    expect(outcomeOf(item('history', 'accepted', 'completed'))).toBe('completed');
    expect(outcomeOf(item('history', 'declined', 'assigned'))).toBe('declined');
    expect(outcomeOf(item('history', 'cancelled', 'cancelled'))).toBe('withdrawn');
    expect(outcomeOf(null)).toBe('withdrawn');
  });

  it('flattenAssignments tags groups and tolerates null data', () => {
    expect(flattenAssignments(null)).toBeNull();
    const flat = flattenAssignments({
      pending: [{ id: 1 }],
      active: [{ id: 2 }],
      history: [{ id: 3 }]
    });
    expect(flat.map((entry) => entry.group)).toEqual(['pending', 'active', 'history']);
  });

  it('buildOutcomeDonutData totals and targets slices per outcome', () => {
    const { total, slices } = buildOutcomeDonutData({
      pending: [item('pending', 'pending', 'assigned')],
      active: [item('active', 'accepted', 'in_progress')],
      history: [item('history', 'declined', 'assigned')]
    });
    expect(total).toBe(3);
    const byOutcome = Object.fromEntries(slices.map((slice) => [slice.outcome, slice]));
    expect(byOutcome.offers.count).toBe(1);
    expect(byOutcome.offers.to).toBe('/dashboard/employee/offers');
    expect(byOutcome.in_progress.to).toBe('/dashboard/employee/current?status=in_progress');
    expect(byOutcome.declined.to).toBe('/dashboard/employee/history?status=declined');
    expect(byOutcome.declined.stage).toBe('new');
  });

  it('shouldShareLocationFix posts first, throttles 30s, breaks on 100m (AUD-051)', () => {
    const base = { lat: 17.385, lng: 78.4867, at: 100000 };
    expect(shouldShareLocationFix(null, base, 100000)).toBe(true);
    expect(shouldShareLocationFix(base, { lat: 17.3851, lng: 78.4867 }, 110000)).toBe(false);
    expect(shouldShareLocationFix(base, { lat: 17.3851, lng: 78.4867 }, 130000)).toBe(true);
    // ~111m north breaks the throttle immediately.
    expect(shouldShareLocationFix(base, { lat: 17.386, lng: 78.4867 }, 110000)).toBe(true);
    expect(locationFixMovedMeters(base, { lat: 17.386, lng: 78.4867 })).toBeGreaterThan(100);
    expect(locationFixMovedMeters(base, base)).toBeLessThan(1);
  });
});
