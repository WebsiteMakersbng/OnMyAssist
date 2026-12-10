// Durable regression coverage for the employee (driver) dashboard redesign
// (spec 0011), mirroring server/tests/customer-dashboard.test.mjs (spec 0010).
// Pure client helpers only: outcome donut, Asia/Kolkata monthly bars, URL
// filter parsing, search matching, pre-status chip counts, and hash reconcile.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMonthlyAssignmentData,
  buildOutcomeDonutData,
  countAssignmentsInMonth,
  filterCurrentJobs,
  filterJobHistory,
  filterOffers,
  outcomeOf,
  parseCurrentJobFilters,
  parseHistoryJobFilters,
  parseOffersFilters,
  reconcileEmployeeHash,
  summarizeEmployeeOverview
} from '../../client/src/dashboards/employee/employeeUtils.js';

function item(id, overrides = {}) {
  return {
    id,
    status: 'pending',
    note: null,
    assignedAt: '2026-02-01T10:00:00.000Z',
    respondedAt: null,
    request: {
      id: 100 + id,
      reference: `REQ-0010${id}`,
      serviceName: 'Driver Assist',
      status: 'assigned',
      paymentStatus: 'paid',
      priceAmount: 69800,
      durationMinutes: 120,
      area: { name: 'Madhapur' },
      customer: { displayName: 'Meera Nair', username: 'meera' },
      answers: [],
      driverBookingSnapshot: null
    },
    ...overrides
  };
}

const NOW = new Date('2026-02-15T10:00:00.000Z');

function sampleData() {
  return {
    pending: [
      item(1, { assignedAt: '2026-02-02T10:00:00.000Z' }),
      item(2, {
        assignedAt: '2026-02-03T10:00:00.000Z',
        request: {
          ...item(2).request, paymentStatus: 'online_pending',
          driverBookingSnapshot: { trip: { pickupAddress: 'Road 36', destination: 'Airport' } }
        }
      })
    ],
    active: [
      item(3, {
        status: 'accepted', assignedAt: '2026-02-04T10:00:00.000Z',
        request: { ...item(3).request, status: 'accepted' }
      }),
      item(4, {
        status: 'accepted', assignedAt: '2025-10-15T10:00:00.000Z',
        request: {
          ...item(4).request, status: 'in_progress',
          answers: [
            { key: 'pickup_address', value: 'HITEC Metro' },
            { key: 'destination', value: 'Gachibowli Stadium' }
          ]
        }
      })
    ],
    history: [
      item(5, {
        status: 'accepted', assignedAt: '2026-02-05T10:00:00.000Z',
        request: { ...item(5).request, status: 'completed' }
      }),
      item(6, {
        status: 'declined', note: 'Already booked that day', assignedAt: '2026-01-10T10:00:00.000Z',
        request: { ...item(6).request, status: 'new' }
      }),
      item(7, {
        status: 'cancelled', assignedAt: '2026-02-06T10:00:00.000Z',
        request: { ...item(7).request, status: 'cancelled' }
      }),
      item(8, {
        status: 'cancelled', assignedAt: '2024-01-01T10:00:00.000Z',
        request: { ...item(8).request, status: 'assigned' }
      })
    ]
  };
}

describe('Employee dashboard outcome classification (spec 0011)', () => {
  it('maps groups, request statuses, and assignment statuses to the six outcomes', () => {
    assert.equal(outcomeOf({ ...item(1), group: 'pending' }), 'offers');
    assert.equal(outcomeOf({ ...item(3), group: 'active', request: { status: 'accepted' } }), 'accepted');
    assert.equal(outcomeOf({ ...item(4), group: 'active', request: { status: 'in_progress' } }), 'in_progress');
    assert.equal(outcomeOf({ ...item(5), group: 'history', request: { status: 'completed' } }), 'completed');
    assert.equal(outcomeOf({ ...item(6), group: 'history', status: 'declined', request: { status: 'new' } }), 'declined');
    assert.equal(outcomeOf({ ...item(7), group: 'history', status: 'cancelled', request: { status: 'cancelled' } }), 'withdrawn');
    // Superseded by dispatch: old assignment cancelled, trip with another driver.
    assert.equal(outcomeOf({ ...item(8), group: 'history', status: 'cancelled', request: { status: 'assigned' } }), 'withdrawn');
  });
});

describe('Employee dashboard overview data (spec 0011)', () => {
  it('aggregates the six outcome donut slices with drilldown targets', () => {
    const donut = buildOutcomeDonutData(sampleData());
    assert.equal(donut.total, 8);
    assert.deepEqual(donut.slices.map((s) => [s.outcome, s.count, s.share, s.to]), [
      ['offers', 2, 25, '/dashboard/employee/offers'],
      ['accepted', 1, 13, '/dashboard/employee/current?status=accepted'],
      ['in_progress', 1, 13, '/dashboard/employee/current?status=in_progress'],
      ['completed', 1, 13, '/dashboard/employee/history?status=completed'],
      ['declined', 1, 13, '/dashboard/employee/history?status=declined'],
      ['withdrawn', 2, 25, '/dashboard/employee/history?status=withdrawn']
    ]);
    assert.equal(buildOutcomeDonutData(null).total, 0);
    assert.equal(buildOutcomeDonutData({ pending: [], active: [], history: [] }).total, 0);
  });

  it('builds six Asia/Kolkata monthly buckets by assignedAt with drilldown priority', () => {
    const bars = buildMonthlyAssignmentData(sampleData(), NOW);
    assert.deepEqual(bars.months.map((m) => m.key), [
      '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'
    ]);
    const feb = bars.months.find((m) => m.key === '2026-02');
    assert.equal(feb.offers, 2);
    assert.equal(feb.current, 1);
    assert.equal(feb.completed, 1);
    assert.equal(feb.closed, 1);
    assert.equal(feb.open, 3);
    assert.equal(feb.finished, 2);
    assert.equal(feb.total, 5);
    assert.equal(feb.to, '/dashboard/employee/history?month=2026-02');
    assert.equal(feb.offersTo, '/dashboard/employee/offers?month=2026-02');
    assert.equal(feb.currentTo, '/dashboard/employee/current?month=2026-02');

    const oct = bars.months.find((m) => m.key === '2025-10');
    assert.equal(oct.current, 1);
    assert.equal(oct.to, '/dashboard/employee/current?month=2025-10');

    const jan = bars.months.find((m) => m.key === '2026-01');
    assert.equal(jan.closed, 1);
    assert.equal(jan.to, '/dashboard/employee/history?month=2026-01');

    const emptyMonth = bars.months.find((m) => m.key === '2025-12');
    assert.equal(emptyMonth.total, 0);
    assert.equal(emptyMonth.to, '/dashboard/employee/history?month=2025-12');
    assert.equal(bars.hasOlderAssignmentsOnly, false);

    const olderOnly = buildMonthlyAssignmentData({
      pending: [], active: [],
      history: [item(9, { assignedAt: '2024-01-01T10:00:00.000Z', request: { ...item(9).request, status: 'completed' } })]
    }, NOW);
    assert.equal(olderOnly.inWindowTotal, 0);
    assert.equal(olderOnly.hasOlderAssignmentsOnly, true);
    assert.equal(olderOnly.maxCount, 1);
  });

  it('summarizes overview counts including availability services', () => {
    const summary = summarizeEmployeeOverview(sampleData(), [
      { id: 1, name: 'Driver Assist', isActive: true, isOnline: true },
      { id: 2, name: 'City Rides', isActive: true, isOnline: false }
    ]);
    assert.equal(summary.firstPending.id, 1);
    assert.equal(summary.pendingCount, 2);
    assert.equal(summary.currentCount, 2);
    assert.equal(summary.inProgressCount, 1);
    assert.equal(summary.acceptedCount, 1);
    assert.equal(summary.historyCount, 4);
    assert.equal(summary.completedCount, 1);
    assert.equal(summary.closedCount, 3);
    assert.equal(summary.totalAssignments, 8);
    assert.equal(summary.onlineCount, 1);
    assert.equal(summary.servicesCount, 2);

    const loading = summarizeEmployeeOverview(null, null);
    assert.equal(loading.pendingCount, null);
    assert.equal(loading.firstPending, null);
    assert.equal(loading.onlineCount, null);
  });
});

describe('Employee dashboard filters (spec 0011)', () => {
  it('parses URL params strictly: first value wins, enums and YYYY-MM validated, q trimmed', () => {
    const firstWins = new URLSearchParams('q=%20%20&status=in_progress&status=accepted&month=2026-13&payment=bogus');
    const current = parseCurrentJobFilters(firstWins);
    assert.equal(current.q, '');
    assert.equal(current.status, 'in_progress');
    assert.equal(current.month, '');
    assert.equal(current.payment, '');

    assert.equal(parseOffersFilters('month=2026-00').month, '');
    assert.equal(parseOffersFilters('month=2026-11&payment=online_pending').payment, 'online_pending');
    assert.equal(parseHistoryJobFilters('status=accepted&month=2026-11').status, '');
    assert.equal(parseHistoryJobFilters('status=declined&month=2026-11').month, '2026-11');
    assert.equal(parseCurrentJobFilters('q=%20airport%20').q, 'airport');
  });

  it('searches reference, customer, snapshot, and legacy answer fields per panel', () => {
    const data = sampleData();

    const byDestination = filterOffers(data.pending, parseOffersFilters('q=airport'));
    assert.deepEqual(byDestination.visible.map((i) => i.id), [2]);

    const byLegacyAnswer = filterCurrentJobs(data.active, parseCurrentJobFilters('q=gachibowli'));
    assert.deepEqual(byLegacyAnswer.visible.map((i) => i.id), [4]);

    const byCustomer = filterCurrentJobs(data.active, parseCurrentJobFilters('q=meera'));
    assert.equal(byCustomer.visible.length, 2);

    const byNote = filterJobHistory(data, parseHistoryJobFilters('q=already booked'));
    assert.deepEqual(byNote.visible.map((i) => i.id), [6]);

    const byReference = filterJobHistory(data, parseHistoryJobFilters('q=REQ-00107'));
    assert.deepEqual(byReference.visible.map((i) => i.id), [7]);
  });

  it('applies payment and month filters before status, with pre-status chip counts', () => {
    const data = sampleData();

    const offersPaid = filterOffers(data.pending, parseOffersFilters('payment=paid'));
    assert.deepEqual(offersPaid.visible.map((i) => i.id), [1]);

    const offersFeb = filterOffers(data.pending, parseOffersFilters('month=2026-02'));
    assert.equal(offersFeb.visible.length, 2);
    const offersJan = filterOffers(data.pending, parseOffersFilters('month=2026-01'));
    assert.equal(offersJan.visible.length, 0);

    const currentNew = filterCurrentJobs(data.active, parseCurrentJobFilters('q=meera&status=in_progress'));
    assert.equal(currentNew.counts.all, 2);
    assert.equal(currentNew.counts.accepted, 1);
    assert.equal(currentNew.counts.in_progress, 1);
    assert.deepEqual(currentNew.visible.map((i) => i.id), [4]);

    const currentOct = filterCurrentJobs(data.active, parseCurrentJobFilters('month=2025-10&status=accepted'));
    assert.equal(currentOct.counts.all, 1);
    assert.equal(currentOct.counts.in_progress, 1);
    assert.equal(currentOct.visible.length, 0);
  });

  it('populates history month options newest first and counts open assignments in month', () => {
    const data = sampleData();
    const feb = filterJobHistory(data, parseHistoryJobFilters('month=2026-02'));
    assert.deepEqual(feb.monthOptions.map((o) => o.value), ['2026-02', '2026-01', '2024-01']);
    assert.equal(feb.openInSelectedMonth, 3);
    assert.deepEqual(feb.visible.map((i) => i.id), [5, 7]);

    const unmatched = filterJobHistory(data, parseHistoryJobFilters('month=2026-11&status=completed'));
    assert.equal(unmatched.visible.length, 0);
    assert.equal(unmatched.monthOptions[0].value, '2026-11');
    assert.equal(unmatched.openInSelectedMonth, 0);
    assert.equal(unmatched.counts.all, 0);

    const declined = filterJobHistory(data, parseHistoryJobFilters('status=declined'));
    assert.equal(declined.counts.all, 4);
    assert.deepEqual(declined.visible.map((i) => i.id), [6]);

    assert.equal(countAssignmentsInMonth(data, '2026-02', ['pending']), 2);
    assert.equal(countAssignmentsInMonth(data, '2026-02', ['pending', 'active']), 3);
    assert.equal(countAssignmentsInMonth(data, '', ['pending']), 0);
  });
});

describe('Employee dashboard hash reconciliation (spec 0011)', () => {
  it('redirects legacy section hashes and deep links, clears hiding filters, and reports missing', () => {
    const data = sampleData();

    assert.equal(reconcileEmployeeHash({ hash: '#job-offers', section: '', searchParams: '', data: null }).action, 'none');
    assert.deepEqual(reconcileEmployeeHash({ hash: '#job-offers', section: '', searchParams: '', data }), {
      action: 'redirect', to: '/dashboard/employee/offers', clearMissing: true
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#current-jobs', section: 'offers', searchParams: '', data }), {
      action: 'redirect', to: '/dashboard/employee/current', clearMissing: true
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#job-history', section: '', searchParams: '', data }), {
      action: 'redirect', to: '/dashboard/employee/history', clearMissing: true
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#availability', section: '', searchParams: '', data }), {
      action: 'redirect', to: '/dashboard/employee/availability', clearMissing: true
    });

    assert.deepEqual(reconcileEmployeeHash({ hash: '#offer-1', section: '', searchParams: '', data }), {
      action: 'redirect', to: '/dashboard/employee/offers#offer-1', clearMissing: true
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#offer-1', section: 'offers', searchParams: '', data }), {
      action: 'focus', kind: 'offer', id: 1
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#offer-2', section: 'offers', searchParams: 'payment=paid', data }), {
      action: 'clear-filters', targetSection: 'offers', kind: 'offer', id: 2, keys: ['q', 'payment', 'month']
    });

    assert.deepEqual(reconcileEmployeeHash({ hash: '#job-4', section: 'current', searchParams: 'status=accepted', data }), {
      action: 'clear-filters', targetSection: 'current', kind: 'job', id: 4, keys: ['q', 'status', 'payment', 'month']
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#job-4', section: 'current', searchParams: 'status=in_progress', data }), {
      action: 'focus', kind: 'job', id: 4
    });

    assert.deepEqual(reconcileEmployeeHash({ hash: '#offer-99', section: 'offers', searchParams: '', data }), {
      action: 'missing', kind: 'offer', id: 99
    });
    assert.deepEqual(reconcileEmployeeHash({ hash: '#something-else', section: '', searchParams: '', data }), {
      action: 'none', clearMissing: true
    });
  });
});
