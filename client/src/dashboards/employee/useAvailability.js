import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

// Shared availability data for the driver dashboard, mirroring how the
// customer dashboard owns trip contacts in its parent. Polls every 10s,
// pauses while a change is saving, and ignores superseded responses.
export function useEmployeeAvailability(token) {
  const [services, setServices] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const versionRef = useRef(0);

  useEffect(() => {
    if (savingId !== null) return undefined;
    const version = ++versionRef.current;
    let controller;

    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      api('/employee/availability', { token, signal })
        .then((result) => {
          if (signal.aborted || version !== versionRef.current) return;
          setServices(result.services);
          setLoadError('');
        })
        .catch((failure) => {
          if (!signal.aborted && version === versionRef.current) setLoadError(failure.message);
        });
    }

    load();
    const timer = window.setInterval(() => {
      if (!document.hidden) load();
    }, 10000);
    return () => {
      versionRef.current += 1;
      window.clearInterval(timer);
      controller?.abort();
    };
  }, [token, reloadTick, savingId]);

  const changeAvailability = useCallback(async (serviceId, isOnline) => {
    setSavingId(serviceId);
    setError('');
    try {
      const result = await api('/employee/availability', {
        method: 'PUT',
        token,
        body: JSON.stringify({ serviceId, isOnline })
      });
      setServices(result.services);
      setLoadError('');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSavingId(null);
    }
  }, [token]);

  const retry = useCallback(() => setReloadTick((value) => value + 1), []);
  const loading = services === null && !loadError;

  return {
    services,
    loading,
    loadError,
    error,
    savingId,
    changeAvailability,
    retry
  };
}
