import { useEffect, useState } from 'react';
import { api } from './api.js';

// Service areas the admin has set up. `state` is 'loading', 'ready' or 'error'.
export function useAreas() {
  const [areas, setAreas] = useState([]);
  const [state, setState] = useState('loading');

  useEffect(() => {
    let active = true;

    api('/areas')
      .then((data) => {
        if (!active) return;
        setAreas(data.areas || []);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('error');
      });

    return () => {
      active = false;
    };
  }, []);

  return { areas, state };
}
