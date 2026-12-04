import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

// Polls requests and employees every 10s and turns employee accept/decline events into toasts.
export function useRequestMonitor(token) {
  const [requests, setRequests] = useState(null);
  const [employees, setEmployees] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [error, setError] = useState('');

  const seenRef = useRef(null);
  const requestRevision = useRef(0);
  const employeeRevision = useRef(0);

  useEffect(() => {
    if (!toasts.length) return;
    const timer = setTimeout(() => setToasts((current) => current.slice(1)), 6000);
    return () => clearTimeout(timer);
  }, [toasts]);

  const refresh = useCallback(async () => {
    const requestVersion = ++requestRevision.current;
    const employeeVersion = ++employeeRevision.current;
    try {
      const [requestData, employeeData] = await Promise.all([
        api('/admin/requests', { token }),
        api('/admin/employees', { token })
      ]);
      if (employeeVersion === employeeRevision.current) setEmployees(employeeData.employees);
      if (requestVersion !== requestRevision.current) return;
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
              message: `${assignment.employee.displayName} ${assignment.status} ${request.reference}`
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
      seenRef.current = new Map(
        incoming.flatMap((request) => (request.assignments || []).map((assignment) => [assignment.id, assignment.status]))
      );
      setRequests(incoming);
      setUpdatedAt(new Date());
      setError('');
    } catch (loadError) {
      if (requestVersion === requestRevision.current) setError(loadError.message);
    }
  }, [token]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 10000);
    return () => clearInterval(interval);
  }, [refresh]);

  const replaceRequest = useCallback((updated) => {
    requestRevision.current += 1;
    // Remember our own changes so the next poll only toasts the employee's response.
    for (const assignment of updated.assignments || []) seenRef.current?.set(assignment.id, assignment.status);
    setRequests((current) => current.map((item) => (item.id === updated.id ? updated : item)));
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
    employees: employees || [],
    employeesLoaded: employees !== null,
    updatedAt,
    error,
    toast: toasts[0] || null,
    refresh,
    replaceRequest,
    refreshEmployees,
    replaceEmployee
  };
}
