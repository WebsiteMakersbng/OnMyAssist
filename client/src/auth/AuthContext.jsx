import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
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

function sessionKey(entry) {
  return entry?.token ? `${entry.token}:${entry.user?.id ?? ''}` : null;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(readSession);
  const [checkState, setCheckState] = useState(() => (readSession()?.token ? 'checking' : 'ready'));
  const [attempt, setAttempt] = useState(0);

  // A refresh token, so a session the sign in dialog just verified is not checked twice.
  const verified = useRef(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const signIn = useCallback((next) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    verified.current = sessionKey(next);
    setSession(next);
    setCheckState('ready');
  }, []);

  const signOut = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    verified.current = null;
    setSession(null);
    setCheckState('ready');
  }, []);

  const retrySessionCheck = useCallback(() => setAttempt((previous) => previous + 1), []);

  const refreshAccount = useCallback(async () => {
    const current = sessionRef.current;
    const currentToken = current?.token;
    const currentUserId = current?.user?.id;
    if (!currentToken) return null;
    try {
      const data = await api('/auth/me', { headers: { Authorization: `Bearer ${currentToken}` } });
      const stored = readSession();
      if (stored?.token !== currentToken || stored?.user?.id !== currentUserId) {
        if (!stored) {
          verified.current = null;
          setSession(null);
          setCheckState('ready');
        } else {
          verified.current = null;
          setSession(stored);
          setCheckState(stored.token ? 'checking' : 'ready');
        }
        return null;
      }
      if (!data?.user) return null;
      setSession((prev) => (prev?.token === currentToken && prev?.user?.id === currentUserId
        ? { ...prev, user: data.user }
        : prev));
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ token: currentToken, user: data.user })
      );
      return data.user;
    } catch (error) {
      const stored = readSession();
      if (stored?.token !== currentToken || stored?.user?.id !== currentUserId) {
        if (!stored) {
          verified.current = null;
          setSession(null);
          setCheckState('ready');
        } else {
          verified.current = null;
          setSession(stored);
          setCheckState(stored.token ? 'checking' : 'ready');
        }
        return null;
      }
      if (error.status === 401 || error.status === 403) {
        signOut();
        return null;
      }
      throw error;
    }
  }, [signOut]);

  // Another tab signing in, out, or switching account changes this tab's identity too.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      const next = readSession();
      const current = sessionRef.current;
      if (next?.token === current?.token && next?.user?.id === current?.user?.id) return;
      verified.current = null;
      setSession(next);
      setCheckState(next?.token ? 'checking' : 'ready');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!session?.token) {
      setCheckState('ready');
      return undefined;
    }
    const key = sessionKey(session);
    if (verified.current === key && attempt === 0) {
      verified.current = null;
      return undefined;
    }
    let active = true;
    const expectedToken = session.token;
    const expectedUserId = session.user?.id;
    setCheckState('checking');
    api('/auth/me', { headers: { Authorization: `Bearer ${expectedToken}` } })
      .then((data) => {
        if (!active || !data?.user) return;
        const stored = readSession();
        if (stored?.token !== expectedToken || stored?.user?.id !== expectedUserId) return;
        setSession((current) => (current?.token === expectedToken && current?.user?.id === expectedUserId
          ? { ...current, user: data.user }
          : current));
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ token: expectedToken, user: data.user })
        );
        setCheckState('ready');
      })
      .catch((error) => {
        if (!active) return;
        const stored = readSession();
        if (stored?.token !== expectedToken || stored?.user?.id !== expectedUserId) return;
        if (error.status === 401 || error.status === 403) {
          signOut();
        } else {
          setCheckState('failed');
        }
      });
    return () => {
      active = false;
    };
  }, [session?.token, session?.user?.id, attempt, signOut]);

  const value = useMemo(
    () => ({
      token: session?.token || null,
      user: session?.user || null,
      checking: checkState === 'checking',
      checkFailed: checkState === 'failed',
      retrySessionCheck,
      refreshAccount,
      signIn,
      signOut
    }),
    [session, checkState, retrySessionCheck, refreshAccount, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
