import { describe, expect, it } from 'vitest';
import {
  buildStatusDonutData,
  isFinished,
  parseCurrentFilters,
  summarizeOverview
} from './customerUtils.js';

// AUD-053 durable coverage for the stable customer helpers.
describe('customerUtils', () => {
  it('isFinished only matches completed/cancelled', () => {
    expect(isFinished({ status: 'completed' })).toBe(true);
    expect(isFinished({ status: 'cancelled' })).toBe(true);
    expect(isFinished({ status: 'accepted' })).toBe(false);
    expect(isFinished(null)).toBe(false);
    expect(isFinished(undefined)).toBe(false);
  });

  it('buildStatusDonutData counts every status with shares and targets', () => {
    const { total, slices } = buildStatusDonutData([
      { status: 'new' },
      { status: 'new' },
      { status: 'completed' },
      { status: 'bogus' }
    ]);
    expect(total).toBe(4);
    const byStatus = Object.fromEntries(slices.map((slice) => [slice.status, slice]));
    expect(byStatus.new.count).toBe(2);
    expect(byStatus.new.share).toBe(50);
    expect(byStatus.completed.count).toBe(1);
    expect(byStatus.completed.to).toBe('/dashboard/customer/history?status=completed');
    expect(byStatus.accepted.to).toBe('/dashboard/customer/current?status=accepted');
    expect(byStatus.cancelled.count).toBe(0);
  });

  it('parseCurrentFilters drops unknown status/payment/month values', () => {
    const parsed = parseCurrentFilters('status=nope&payment=paid&month=2026-13');
    expect(parsed.status).toBe('');
    expect(parsed.payment).toBe('paid');
    expect(parsed.month).toBe('');
    expect(parsed.hasActiveFilters).toBe(true);
  });

  it('summarizeOverview derives counts from loaded requests', () => {
    const summary = summarizeOverview([
      { status: 'new', paymentStatus: 'online_pending' },
      { status: 'accepted', paymentStatus: 'paid' },
      { status: 'completed', paymentStatus: 'paid' }
    ], [{ city: 'Hyderabad' }, { city: ' hyderabad ' }]);
    expect(summary.currentCount).toBe(2);
    expect(summary.confirmedCount).toBe(1);
    expect(summary.awaitingPaymentCount).toBe(1);
    expect(summary.completedCount).toBe(1);
    expect(summary.contactsCount).toBe(2);
    expect(summary.distinctCitiesCount).toBe(1);
  });
});
