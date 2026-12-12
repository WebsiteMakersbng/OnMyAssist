import { describe, expect, it } from 'vitest';
import { mergeDeltaRequests } from './useRequestMonitor.js';

// AUD-018: delta polls merge changed rows by id into the loaded list.
describe('mergeDeltaRequests', () => {
  const row = (id, createdAt, status = 'new') => ({ id, createdAt, status });

  it('replaces a changed row in place and keeps unchanged rows', () => {
    const current = [row(3, '2026-12-05T03:00:00.000Z'), row(2, '2026-12-05T02:00:00.000Z'), row(1, '2026-12-05T01:00:00.000Z')];
    const merged = mergeDeltaRequests(current, [row(2, '2026-12-05T02:00:00.000Z', 'assigned')]);
    expect(merged.map((request) => request.id)).toEqual([3, 2, 1]);
    expect(merged[1].status).toBe('assigned');
  });

  it('inserts a new booking at the front in created order', () => {
    const current = [row(2, '2026-12-05T02:00:00.000Z')];
    const merged = mergeDeltaRequests(current, [row(3, '2026-12-05T03:00:00.000Z')]);
    expect(merged.map((request) => request.id)).toEqual([3, 2]);
  });

  it('updates a row loaded on an older page without duplicating it', () => {
    const current = [row(9, '2026-12-05T09:00:00.000Z'), row(1, '2026-12-01T01:00:00.000Z')];
    const merged = mergeDeltaRequests(current, [row(1, '2026-12-01T01:00:00.000Z', 'completed')]);
    expect(merged).toHaveLength(2);
    expect(merged[1].status).toBe('completed');
  });

  it('returns the current list sorted when nothing changed', () => {
    const current = [row(1, '2026-12-05T01:00:00.000Z'), row(2, '2026-12-05T02:00:00.000Z')];
    expect(mergeDeltaRequests(current, []).map((request) => request.id)).toEqual([2, 1]);
    expect(mergeDeltaRequests(null, [row(1, '2026-12-05T01:00:00.000Z')])).toHaveLength(1);
  });
});
