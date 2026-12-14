import { localizedLabels } from '../../i18n.js';

// Sub pages of the admin dashboard, as they appear in the address.
export const ADMIN_SECTIONS = [
  'requests', 'finance', 'employees', 'hiring', 'areas', 'services', 'payouts',
  'enquiries', 'customers', 'issues', 'audit-log', 'profile'
];

// When the current wait started: booking creation while unassigned, the
// latest pending offer while awaiting a reply (AUD-039).
export function waitStartedAt(request) {
  if (!request) return null;
  if (request.status === 'assigned') {
    const pending = [...(request.assignments || [])].reverse()
      .find((assignment) => assignment.status === 'pending');
    return pending?.assignedAt || request.assignments?.at(-1)?.assignedAt || request.createdAt;
  }
  return request.createdAt;
}

export function waitMinutes(request, now = Date.now()) {
  const started = waitStartedAt(request);
  if (!started) return 0;
  const elapsed = now - new Date(started).getTime();
  return Number.isFinite(elapsed) && elapsed > 0 ? elapsed / 60000 : 0;
}

export function formatWait(minutes) {
  const total = Math.floor(Number(minutes) || 0);
  if (total < 1) return '<1m';
  if (total < 60) return `${total}m`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function slaBreached(request, sla, now = Date.now()) {
  if (!['new', 'assigned'].includes(request?.status)) return false;
  return waitMinutes(request, now) > (Number(sla) || 60);
}

export function isDispatchable(request) {
  return request.paymentMethod !== 'online' || request.paymentStatus === 'paid';
}

// AUD-069: declining an offer returns the request to the 'new' queue with
// the declined assignment as its latest, so it needs a new driver.
export function needsReassignment(request) {
  return ['new', 'assigned'].includes(request?.status)
    && request.assignments?.at(-1)?.status === 'declined';
}

// AUD-061: English copy today (te/hi fall back to it until translated).
export const STATUS_LABELS = localizedLabels(
  ['new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'],
  'adminStatus'
);
