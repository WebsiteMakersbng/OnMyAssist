import { isBookingPhone } from './services.js';
import { inTransaction } from './requests.js';
import { normalizeRiderCity, RIDER_CITY_ERROR } from '../../shared/driver-trip.mjs';
import { query } from './db.js';

export const TRIP_CONTACT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]/u;

function timestampOf(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  return value ?? null;
}

const contactFromRow = (row) => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  city: row.city,
  createdAt: timestampOf(row.created_at),
  updatedAt: timestampOf(row.updated_at)
});

export function validateTripContact(body) {
  const errors = {};
  const rawName = typeof body?.name === 'string' ? body.name.trim() : '';
  const name = rawName && !CONTROL_CHARACTERS.test(rawName) && rawName.length <= 120 ? rawName : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const city = normalizeRiderCity(body?.city);

  if (!name) errors.name = 'Enter a rider name of 1 to 120 characters without line breaks.';
  if (!isBookingPhone(phone)) errors.phone = 'Enter a valid phone number with at least seven digits.';
  if (!city) errors.city = RIDER_CITY_ERROR;
  return { errors, contact: { name, phone, city } };
}

export async function listTripContacts(customerId) {
  const rows = await query(
    'SELECT id, name, phone, city, created_at, updated_at FROM customer_trip_contacts WHERE customer_id = ? ORDER BY name ASC, id ASC',
    [customerId]
  );
  return rows.map(contactFromRow);
}

// One client generated ID per save action. A retry with the same values returns
// the saved row; a different payload for that ID is a conflict, and a removed ID
// can never be restored by a delayed retry.
export async function saveTripContact(customerId, body) {
  const errors = {};
  if (typeof body?.id !== 'string' || !TRIP_CONTACT_ID_RE.test(body.id)) {
    errors.id = 'Send a valid contact reference.';
  }
  const { errors: fieldErrors, contact } = validateTripContact(body);
  Object.assign(errors, fieldErrors);
  if (Object.keys(errors).length) {
    return { status: 400, body: { error: 'Check the contact details.', details: errors } };
  }

  const id = body.id.toLowerCase();
  return inTransaction(async (db) => {
    await db.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [customerId]);
    const [removed] = await db.execute(
      'SELECT contact_id FROM customer_trip_contact_removals WHERE customer_id = ? AND contact_id = ?',
      [customerId, id]
    );
    if (removed.length) {
      return { status: 409, body: { error: 'This contact was removed.', code: 'trip_contact_removed' } };
    }

    const [rows] = await db.execute(
      'SELECT id, customer_id, name, phone, city, created_at, updated_at FROM customer_trip_contacts WHERE id = ?',
      [id]
    );
    const existing = rows[0];
    if (existing) {
      const sameAccount = existing.customer_id === customerId;
      const sameValues = existing.name === contact.name && existing.phone === contact.phone &&
        existing.city === contact.city;
      if (!sameAccount || !sameValues) {
        return {
          status: 409,
          body: { error: 'This contact cannot be saved. Try again with a new contact.', code: 'trip_contact_conflict' }
        };
      }
      return { status: 200, body: { contact: contactFromRow(existing) } };
    }

    await db.execute(
      'INSERT INTO customer_trip_contacts (id, customer_id, name, phone, city) VALUES (?, ?, ?, ?, ?)',
      [id, customerId, contact.name, contact.phone, contact.city]
    );
    const [inserted] = await db.execute(
      'SELECT id, name, phone, city, created_at, updated_at FROM customer_trip_contacts WHERE id = ?',
      [id]
    );
    return { status: 201, body: { contact: contactFromRow(inserted[0]) } };
  });
}

// Updates an existing saved contact in place while keeping its UUID, created_at,
// and past booking snapshots unchanged.
export async function updateTripContact(customerId, rawId, body) {
  const errors = {};
  if (typeof rawId !== 'string' || !TRIP_CONTACT_ID_RE.test(rawId)) {
    errors.id = 'Send a valid contact reference.';
  }
  const { errors: fieldErrors, contact } = validateTripContact(body);
  Object.assign(errors, fieldErrors);
  if (Object.keys(errors).length) {
    return {
      status: 400,
      body: {
        error: Object.keys(fieldErrors).length ? 'Check the contact details.' : 'Invalid contact reference.',
        details: errors
      }
    };
  }

  const id = rawId.toLowerCase();
  return inTransaction(async (db) => {
    await db.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [customerId]);
    const [removed] = await db.execute(
      'SELECT contact_id FROM customer_trip_contact_removals WHERE customer_id = ? AND contact_id = ?',
      [customerId, id]
    );
    if (removed.length) {
      return { status: 409, body: { error: 'This contact was removed.', code: 'trip_contact_removed' } };
    }

    const [rows] = await db.execute(
      'SELECT id, customer_id, name, phone, city, created_at, updated_at FROM customer_trip_contacts WHERE id = ? FOR UPDATE',
      [id]
    );
    const existing = rows[0];
    if (!existing || existing.customer_id !== customerId) {
      return { status: 404, body: { error: 'Contact not found.' } };
    }

    if (existing.name === contact.name && existing.phone === contact.phone && existing.city === contact.city) {
      return { status: 200, body: { contact: contactFromRow(existing) } };
    }

    await db.execute(
      'UPDATE customer_trip_contacts SET name = ?, phone = ?, city = ? WHERE id = ? AND customer_id = ?',
      [contact.name, contact.phone, contact.city, id, customerId]
    );
    const [updated] = await db.execute(
      'SELECT id, name, phone, city, created_at, updated_at FROM customer_trip_contacts WHERE id = ?',
      [id]
    );
    return { status: 200, body: { contact: contactFromRow(updated[0]) } };
  });
}

// Removing writes the placeholder row that blocks a delayed save retry. A valid ID
// that is not on this account's list is the same 204 response and writes nothing.
export async function removeTripContact(customerId, rawId) {
  if (typeof rawId !== 'string' || !TRIP_CONTACT_ID_RE.test(rawId)) {
    return { status: 400, body: { error: 'Invalid contact reference.' } };
  }
  const id = rawId.toLowerCase();
  return inTransaction(async (db) => {
    await db.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [customerId]);
    const [rows] = await db.execute(
      'SELECT customer_id FROM customer_trip_contacts WHERE id = ? FOR UPDATE',
      [id]
    );
    if (rows[0]?.customer_id === customerId) {
      await db.execute('DELETE FROM customer_trip_contacts WHERE id = ?', [id]);
      await db.execute(
        `INSERT INTO customer_trip_contact_removals (customer_id, contact_id) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE removed_at = removed_at`,
        [customerId, id]
      );
    }
    return { status: 204 };
  });
}
