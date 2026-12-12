import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';

const AuthContext = createContext(null);
const STORAGE_KEY = 'oma.auth';
const ROLES = ['customer', 'employee', 'admin'];

// Only the user profile is persisted. The session itself lives in the
// httpOnly cookie set by the server (AUD-003); any token handed to signIn
// stays in memory for this tab and is never written to localStorage.
function readStoredUser() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (parsed?.user?.role && ROLES.includes(parsed.user.role)) return parsed.user;
    return null;
  } catch {
    return null;
  }
}

function persistUser(user) {
  if (user) window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ user }));
  else window.localStorage.removeItem(STORAGE_KEY);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);
  const [token, setToken] = useState(null);
  const [checkState, setCheckState] = useState(() => (readStoredUser() ? 'checking' : 'ready'));
  const [attempt, setAttempt] = useState(0);
  // Set only when the server ends the session (401/403), so the login page
  // can say so instead of ejecting silently (AUD-029).
  const [sessionEnded, setSessionEnded] = useState(false);

  const userRef = useRef(user);
  userRef.current = user;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const verifiedUserId = useRef(null);

  const signIn = useCallback((next) => {
    const nextUser = next?.user || null;
    setToken(next?.token || null);
    verifiedUserId.current = nextUser?.id ?? null;
    setUser(nextUser);
    persistUser(nextUser);
    setCheckState('ready');
    setSessionEnded(false);
  }, []);

  const signOut = useCallback((options) => {
    if (options?.expired === true) setSessionEnded(true);
    verifiedUserId.current = null;
    setToken(null);
    setUser(null);
    persistUser(null);
    setCheckState('ready');
  }, []);

  const retrySessionCheck = useCallback(() => setAttempt((previous) => previous + 1), []);

  const refreshAccount = useCallback(async () => {
    const expectedUserId = userRef.current?.id;
    if (expectedUserId == null && !tokenRef.current) return null;
    try {
      const data = await api('/auth/me', tokenRef.current ? { token: tokenRef.current } : {});
      if (userRef.current?.id !== expectedUserId) return null;
      if (!data?.user) return null;
      setUser(data.user);
      persistUser(data.user);
      return data.user;
    } catch (error) {
      if (userRef.current?.id !== expectedUserId) return null;
      if (error.status === 401 || error.status === 403) {
        signOut({ expired: true });
        return null;
      }
      throw error;
    }
  }, [signOut]);

  // Another tab signing in, out, or switching account changes this tab too.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      const stored = readStoredUser();
      const currentId = userRef.current?.id ?? null;
      if ((stored?.id ?? null) === currentId && stored?.role === userRef.current?.role) return;
      verifiedUserId.current = null;
      setToken(null);
      setUser(stored);
      setCheckState(stored ? 'checking' : 'ready');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!user) {
      setCheckState('ready');
      return undefined;
    }
    if (verifiedUserId.current === user.id && attempt === 0) {
      verifiedUserId.current = null;
      return undefined;
    }
    const expectedUserId = user.id;
    const expectedToken = token;
    let active = true;
    setCheckState('checking');
    api('/auth/me', expectedToken ? { token: expectedToken } : {})
      .then((data) => {
        if (!active || !data?.user) return;
        if (userRef.current?.id !== expectedUserId) return;
        // A profile persisted by an older build included a raw token;
        // rewrite storage in the profile-only shape.
        setUser(data.user);
        persistUser(data.user);
        setCheckState('ready');
      })
      .catch((error) => {
        if (!active) return;
        if (userRef.current?.id !== expectedUserId) return;
        if (error.status === 401 || error.status === 403) {
          signOut({ expired: true });
        } else {
          setCheckState('failed');
        }
      });
    return () => {
      active = false;
    };
    // Re-check when the stored profile identity changes or a retry is asked.
  }, [user?.id, attempt, signOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(
    () => ({
      token,
      user,
      sessionEnded,
      checking: checkState === 'checking',
      checkFailed: checkState === 'failed',
      retrySessionCheck,
      refreshAccount,
      signIn,
      signOut
    }),
    [token, user, sessionEnded, checkState, retrySessionCheck, refreshAccount, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
