import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../../api.js';
import PayoutsPanel from './PayoutsPanel.jsx';

vi.mock('../../api.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, api: vi.fn() };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// AUD-037: per-driver totals computed from the loaded payouts list.
describe('PayoutsPanel per-driver totals', () => {
  it('sums gross, paid and pending per driver, excluding voided amounts from paid', async () => {
    api.mockResolvedValueOnce({
      commissionPercent: 10,
      nextCursor: null,
      payouts: [
        { id: 1, serviceName: 'Driver Assist', reference: 'OMA-1', customerName: 'Asha', employeeName: 'Sana', bookingTotal: 2000, commissionAmount: 200, driverShareAmount: 1800, amount: '1800', paidAt: '2026-01-02T00:00:00.000Z', voidedAt: null, paymentStatus: 'paid' },
        { id: 2, serviceName: 'Driver Assist', reference: 'OMA-2', customerName: 'Bala', employeeName: 'Sana', bookingTotal: 1000, commissionAmount: 100, driverShareAmount: 900, amount: null, paidAt: null, voidedAt: null, paymentStatus: 'paid' },
        { id: 3, serviceName: 'Driver Assist', reference: 'OMA-3', customerName: 'Cory', employeeName: 'Ravi', bookingTotal: 3000, commissionAmount: 300, driverShareAmount: 2700, amount: '2700', paidAt: '2026-01-03T00:00:00.000Z', voidedAt: '2026-01-04T00:00:00.000Z', voidReason: 'Wrong amount', paymentStatus: 'paid' },
        { id: 4, serviceName: 'Driver Assist', reference: 'OMA-4', customerName: 'Diya', employeeName: 'Ravi', bookingTotal: 500, commissionAmount: 50, driverShareAmount: 450, amount: '450', paidAt: '2026-01-05T00:00:00.000Z', voidedAt: null, paymentStatus: 'paid' }
      ]
    });

    render(<MemoryRouter><PayoutsPanel token="token" /></MemoryRouter>);
    await screen.findByText('Per-driver payout totals');

    const rowFor = (name) => screen.getAllByRole('row')
      .find((row) => row.textContent.includes(name))?.textContent;
    expect(rowFor('Sana')).toContain('₹3,000'); // gross 2000 + 1000
    expect(rowFor('Sana')).toContain('₹1,800'); // paid
    expect(rowFor('Sana')).toContain('₹900'); // pending driver share
    expect(rowFor('Ravi')).toContain('₹3,500'); // gross 3000 + 500
    expect(rowFor('Ravi')).toContain('₹450'); // paid excludes the voided ₹2,700
    expect(rowFor('Ravi')).toContain('₹2,700'); // voided share back to pending
  });
});
