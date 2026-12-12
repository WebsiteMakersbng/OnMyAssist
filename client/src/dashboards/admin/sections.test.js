import { describe, expect, it } from 'vitest';
import { needsReassignment } from './sections.js';

// AUD-069: a declined offer returns the request to the 'new' queue.
describe('needsReassignment', () => {
  const declined = { status: 'declined' };

  it('flags a new request whose latest assignment was declined', () => {
    expect(needsReassignment({ status: 'new', assignments: [declined] })).toBe(true);
  });

  it('flags an assigned request whose latest assignment was declined', () => {
    expect(needsReassignment({ status: 'assigned', assignments: [declined] })).toBe(true);
  });

  it('does not flag requests with a live or accepted latest assignment', () => {
    expect(needsReassignment({ status: 'new', assignments: [declined, { status: 'pending' }] })).toBe(false);
    expect(needsReassignment({ status: 'new', assignments: [] })).toBe(false);
    expect(needsReassignment({ status: 'new' })).toBe(false);
  });

  it('does not flag closed requests or missing data', () => {
    expect(needsReassignment({ status: 'completed', assignments: [declined] })).toBe(false);
    expect(needsReassignment(null)).toBe(false);
  });
});
