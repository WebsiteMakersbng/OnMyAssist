// Sub pages of the admin dashboard, as they appear in the address.
export const ADMIN_SECTIONS = ['requests', 'employees', 'areas', 'services', 'payouts'];

export function isDispatchable(request) {
  return request.paymentMethod !== 'online' || request.paymentStatus === 'paid';
}

export const STATUS_LABELS = {
  new: 'Unassigned',
  assigned: 'Awaiting reply',
  accepted: 'Accepted',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled'
};
