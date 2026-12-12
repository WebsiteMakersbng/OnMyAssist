import { t } from '../../i18n.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

// Polls requests and employees every 10s and turns employee accept/decline events into toasts.
// Full polls read only page 1 (limit=100, AUD-018); older pages loaded
// through loadMoreRequests are kept merged behind it (tracked in
// extraIdsRef) so a full poll replaces page 1 without dropping the pages
// the admin already loaded. Interval polls are deltas (?since=<syncCursor>,
// AUD-018): the server returns only rows changed since the last sync and
// they merge by id, so unchanged data transfers and re-renders nothing.
// Returning to a visible tab always full-refetches and resets the cursor.

// Merge delta rows into the loaded list by id, newest first (the order
// loadRequests returns), so consumers see one stable list shape.
export function mergeDeltaRequests(current, incoming) {
  const byId = new Map((current || []).map((request) => [request.id, request]));
  for (const request of incoming || []) byId.set(request.id, request);
  const createdMs = (request) => {
    const ms = new Date(request.createdAt).getTime();
    return Number.isFinite(ms) ? ms : 0;
  };
  return [...byId.values()].sort((a, b) => createdMs(b) - createdMs(a) || b.id - a.id);
}
export function useRequestMonitor(token) {
  const [requests, setRequests] = useState(null);
  const [employees, setEmployees] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [slaMinutes, setSlaMinutes] = useState(60);
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const seenRef = useRef(null);
  const requestRevision = useRef(0);
  const employeeRevision = useRef(0);
  const requestsRef = useRef(null);
  const cursorRef = useRef(null);
  const extraIdsRef = useRef(new Set());
  const loadingMoreRef = useRef(false);
  const syncRef = useRef(null);

  // AUD-069: toasts stack and each dismisses itself (~6s, handled by the
  // shared Toasts component); events are no longer drained one per 6s.
  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  // Public callers (retry, dialog close, tab-visible) get a full poll;
  // the interval passes 'delta' once a syncCursor exists.
  const refresh = useCallback(async (mode = 'full') => {
    const requestVersion = ++requestRevision.current;
    const employeeVersion = ++employeeRevision.current;
    const delta = mode === 'delta' && Boolean(syncRef.current);
    try {
      const [requestData, employeeData] = await Promise.all([
        api(delta
          ? `/admin/requests?since=${encodeURIComponent(syncRef.current)}`
          : '/admin/requests?limit=100', { token }),
        api('/admin/employees', { token })
      ]);
      if (employeeVersion === employeeRevision.current) setEmployees(employeeData.employees);
      if (requestVersion !== requestRevision.current) return;
      // Delta hit the server cap: the watermark cannot advance, so
      // resync from a full page-1 read instead of merging partial rows.
      if (delta && requestData.syncCursor == null) return refresh('full');
      const incoming = requestData.requests;
      const previous = seenRef.current;
      const events = [];
      for (const request of incoming) {
        for (const assignment of request.assignments || []) {
          const before = previous?.get(assignment.id);
          if (
            before &&
            before !== assignment.status &&
            (assignment.status === 'accepted' || assignment.status === 'declined')
          ) {
            events.push({
              id: `${assignment.id}-${assignment.status}`,
              message: `${assignment.employee.displayName} ${assignment.status} ${request.reference}`,
              to: `/dashboard/admin/requests?reference=${encodeURIComponent(request.reference)}`,
              linkLabel: t('monitor.viewRequest')
            });
          }
        }
      }
      if (events.length) {
        setToasts((current) => [
          ...current,
          ...events.filter((event) => !current.some((item) => item.id === event.id))
        ]);
      }
      if (delta) {
        if (!seenRef.current) seenRef.current = new Map();
        for (const request of incoming) {
          for (const assignment of request.assignments || []) {
            seenRef.current.set(assignment.id, assignment.status);
          }
        }
      } else {
        seenRef.current = new Map(
          incoming.flatMap((request) => (request.assignments || []).map((assignment) => [assignment.id, assignment.status]))
        );
      }
      let merged;
      if (delta) {
        merged = mergeDeltaRequests(requestsRef.current, incoming);
      } else {
        const incomingIds = new Set(incoming.map((request) => request.id));
        const extras = (requestsRef.current || []).filter(
          (request) => extraIdsRef.current.has(request.id) && !incomingIds.has(request.id)
        );
        merged = extras.length ? [...incoming, ...extras] : incoming;
        if (!extras.length) {
          extraIdsRef.current = new Set();
          cursorRef.current = requestData.nextCursor ?? null;
          setNextCursor(cursorRef.current);
        }
      }
      syncRef.current = requestData.syncCursor ?? null;
      requestsRef.current = merged;
      setRequests(merged);
      if (Number(requestData.slaMinutes) > 0) setSlaMinutes(Number(requestData.slaMinutes));
      setUpdatedAt(new Date());
      setError('');
    } catch (loadError) {
      if (requestVersion === requestRevision.current) setError(loadError.message);
    }
  }, [token]);

  useEffect(() => {
    refresh();
    // Pause polling while the tab is hidden (AUD-050); a visible return
    // full-refetches (resetting the delta cursor) instead of a stale delta.
    const interval = setInterval(() => {
      if (!document.hidden) refresh('delta');
    }, 10000);
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const loadMoreRequests = useCallback(async () => {
    if (!cursorRef.current || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const version = requestRevision.current;
    try {
      const data = await api(`/admin/requests?limit=100&cursor=${encodeURIComponent(cursorRef.current)}`, { token });
      if (version !== requestRevision.current) return;
      const incoming = data.requests || [];
      const current = requestsRef.current || [];
      const known = new Set(current.map((request) => request.id));
      const fresh = incoming.filter((request) => !known.has(request.id));
      for (const request of fresh) extraIdsRef.current.add(request.id);
      const merged = [...current, ...fresh];
      requestsRef.current = merged;
      cursorRef.current = data.nextCursor ?? null;
      setNextCursor(cursorRef.current);
      setRequests(merged);
      if (Number(data.slaMinutes) > 0) setSlaMinutes(Number(data.slaMinutes));
      setError('');
    } catch (loadError) {
      if (version === requestRevision.current) setError(loadError.message);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [token]);

  const replaceRequest = useCallback((updated) => {
    requestRevision.current += 1;
    // Remember our own changes so the next poll only toasts the employee's response.
    for (const assignment of updated.assignments || []) seenRef.current?.set(assignment.id, assignment.status);
    requestsRef.current = (requestsRef.current || []).map((item) => (item.id === updated.id ? updated : item));
    setRequests((current) => (current || []).map((item) => (item.id === updated.id ? updated : item)));
  }, []);

  // Employee job counts change after an assignment; refresh them straight away.
  const refreshEmployees = useCallback(() => {
    const version = ++employeeRevision.current;
    api('/admin/employees', { token })
      .then((data) => {
        if (version === employeeRevision.current) setEmployees(data.employees);
      })
      .catch(() => {});
  }, [token]);

  const replaceEmployee = useCallback((employee) => {
    employeeRevision.current += 1;
    setEmployees((current) => current.some((item) => item.id === employee.id)
      ? current.map((item) => item.id === employee.id ? employee : item)
      : [...current, employee]);
  }, []);

  return {
    requests,
    nextCursor,
    loadingMore,
    loadMoreRequests,
    slaMinutes,
    employees: employees || [],
    employeesLoaded: employees !== null,
    updatedAt,
    error,
    toasts,
    dismissToast,
    toast: toasts[0] || null,
    refresh,
    replaceRequest,
    refreshEmployees,
    replaceEmployee
  };
}
