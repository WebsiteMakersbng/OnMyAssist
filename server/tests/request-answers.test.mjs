import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.DB_HOST ||= '127.0.0.1';
process.env.DB_USER ||= 'test';
process.env.DB_NAME ||= 'test';
const { requestFromRow } = await import('../src/requests.js');

const baseRow = {
  id: 9101, service_id: 1, service_name: 'Driver Assist',
  price_amount: 698, duration_minutes: 120, quote: null,
  driver_booking_snapshot: null, status: 'new',
  created_at: '2026-12-14 10:00:00', updated_at: '2026-12-14 10:00:00',
  customer_id: 1, customer_name: 'Demo Customer', customer_username: 'customer'
};

describe('requestFromRow answers', () => {
  it('normalizes object answers to labeled entries', () => {
    const out = requestFromRow({
      ...baseRow,
      answers: { contact_phone: '+91 90000 00001', pickup_location: { lat: 17.43, lng: 78.44 } }
    });
    assert.deepEqual(out.answers, [
      { key: 'contact_phone', label: 'contact_phone', type: 'text', value: '+91 90000 00001' },
      { key: 'pickup_location', label: 'pickup_location', type: 'location', value: { lat: 17.43, lng: 78.44 } }
    ]);
  });

  it('passes list answers through unchanged', () => {
    const list = [{ key: 'contact_phone', label: 'Contact phone', type: 'phone', value: '+91 90000 00001' }];
    const out = requestFromRow({ ...baseRow, answers: JSON.stringify(list) });
    assert.deepEqual(out.answers, list);
  });

  it('falls back to an empty list for missing answers', () => {
    const out = requestFromRow({ ...baseRow, answers: null });
    assert.deepEqual(out.answers, []);
  });
});
