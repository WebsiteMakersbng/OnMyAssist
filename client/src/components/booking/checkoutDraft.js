import { api } from '../../api.js';

const KEY = 'oma.booking.checkout';

export function readPendingBooking() {
  try {
    const pending = JSON.parse(window.sessionStorage.getItem(KEY));
    return pending?.payload?.submissionId && pending.ownerId ? pending : null;
  } catch {
    return null;
  }
}

export function savePendingBooking(payload, ownerId) {
  const pending = { payload: { ...payload, submissionId: crypto.randomUUID() }, ownerId };
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(pending));
  } catch {
    throw new Error('This tab could not save your booking submission. Allow session storage to book.');
  }
  return pending;
}

export async function submitSavedBooking(pending, token) {
  try {
    const result = await api('/customer/requests', {
      method: 'POST', token, body: JSON.stringify(pending.payload),
      headers: { 'X-Booking-Customer-Id': String(pending.ownerId) }
    });
    if (!result?.request?.id) throw new Error('The booking response was incomplete. Check the submission again.');
    window.sessionStorage.removeItem(KEY);
    return result;
  } catch (error) {
    const definitive = [400, 404, 409, 413, 422].includes(error.status) &&
      error.code !== 'booking_submission_conflict';
    if (definitive) {
      window.sessionStorage.removeItem(KEY);
      error.bookingRejected = true;
    }
    throw error;
  }
}
