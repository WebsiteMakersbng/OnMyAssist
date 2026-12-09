import { useEffect, useState } from 'react';
import { api } from './api.js';

// Public service list. `state` is 'loading', 'ready' or 'error'.
export function useServices() {
  const [services, setServices] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState('loading');

  useEffect(() => {
    let active = true;

    api('/services')
      .then((data) => {
        if (!active) return;
        setServices(data.services || []);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('error');
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  function retry() {
    setState('loading');
    setAttempt((previous) => previous + 1);
  }

  return { services, state, retry };
}
