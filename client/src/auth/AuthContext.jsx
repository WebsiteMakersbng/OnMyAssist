import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const AuthContext = createContext(null);
const STORAGE_KEY = 'oma.auth';

function readSession() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (parsed?.token && parsed?.user?.role) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(readSession);

  const signIn = useCallback((next) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setSession(next);
  }, []);

  const signOut = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setSession(null);
  }, []);

  useEffect(() => {
    if (!session?.token) return undefined;
    let active = true;
    api('/auth/me', { headers: { Authorization: `Bearer ${session.token}` } })
      .then((data) => {
        if (!active || !data?.user) return;
        setSession((current) => (current ? { ...current, user: data.user } : current));
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ token: session.token, user: data.user })
        );
      })
      .catch((error) => {
        if (active && error.status === 401) signOut();
      });
    return () => {
      active = false;
    };
  }, [session?.token, signOut]);

  const value = useMemo(
    () => ({
      token: session?.token || null,
      user: session?.user || null,
      signIn,
      signOut
    }),
    [session, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
