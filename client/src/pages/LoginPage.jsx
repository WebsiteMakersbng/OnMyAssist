import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Briefcase, IdCard, Shield } from '../components/Icons.jsx';
import './login.css';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { DEMO_ACCOUNTS } from '../auth/demoAccounts.js';

const ROLES = [
  { id: 'customer', label: 'Customer', icon: Briefcase },
  { id: 'employee', label: 'Employee', icon: IdCard },
  { id: 'admin', label: 'Admin', icon: Shield }
];

export default function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { token, user, signIn } = useAuth();
  const requestedRole = searchParams.get('role');
  const role = ROLES.some((entry) => entry.id === requestedRole) ? requestedRole : 'customer';
  const { label: roleLabel } = ROLES.find((entry) => entry.id === role);
  const [form, setForm] = useState(() => ({ ...DEMO_ACCOUNTS[role] }));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [motionPaused, setMotionPaused] = useState(true);
  const videoRef = useRef(null);
  const tabRefs = useRef({});

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!preference.matches) video.play().catch(() => {});
    const pauseIfReduced = (event) => {
      if (event.matches) video.pause();
    };
    preference.addEventListener('change', pauseIfReduced);
    return () => preference.removeEventListener('change', pauseIfReduced);
  }, []);

  function toggleMotion() {
    const video = videoRef.current;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }

  if (token && user) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }

  const selectRole = (next) => {
    setError('');
    setForm({ ...DEMO_ACCOUNTS[next] });
    setSearchParams({ role: next });
  };

  const handleTabKeys = (event) => {
    const index = ROLES.findIndex((entry) => entry.id === role);
    let next = null;
    if (event.key === 'ArrowRight') next = ROLES[(index + 1) % ROLES.length];
    if (event.key === 'ArrowLeft') next = ROLES[(index + ROLES.length - 1) % ROLES.length];
    if (event.key === 'Home') next = ROLES[0];
    if (event.key === 'End') next = ROLES[ROLES.length - 1];
    if (!next) return;
    event.preventDefault();
    selectRole(next.id);
    tabRefs.current[next.id]?.focus();
  };

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
  };

  async function handleSubmit(event) {
    event.preventDefault();
    setPending(true);
    setError('');

    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify(role === 'customer'
          ? { role, identifier: form.username, password: form.password }
          : { role, username: form.username, password: form.password })
      });
      signIn({ token: result.token, user: result.user });
      navigate(`/dashboard/${result.user.role}`, { replace: true });
    } catch (submitError) {
      setError(submitError.details ? Object.values(submitError.details)[0] : submitError.message);
      setPending(false);
    }
  }

  return (
    <div className="login-page">
      <div className="shell">
        <div className="login-card">
          <div className="login-card__form">
            <h1 className="visually-hidden">Login</h1>
            <div className="login-tabs" role="tablist" aria-label="Sign in as" onKeyDown={handleTabKeys}>
              {ROLES.map((entry) => (
                <button
                  key={entry.id}
                  ref={(node) => {
                    tabRefs.current[entry.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${entry.id}`}
                  aria-selected={entry.id === role}
                  aria-controls="login-panel"
                  tabIndex={entry.id === role ? 0 : -1}
                  className="login-tab"
                  onClick={() => selectRole(entry.id)}
                >
                  <entry.icon size={18} />
                  {entry.label}
                </button>
              ))}
            </div>

            <div id="login-panel" role="tabpanel" aria-labelledby={`tab-${role}`}>
              <form onSubmit={handleSubmit}>
                {error && (
                  <p className="alert" role="alert">
                    {error}
                  </p>
                )}

                <div className="field">
                  <label htmlFor="username">{role === 'customer' ? 'Mobile, email, or username' : 'Username'}</label>
                  <input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={form.username}
                    onChange={update('username')}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="password">Password</label>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    value={form.password}
                    onChange={update('password')}
                    required
                  />
                </div>

                <div className="login-card__submit">
                  <button type="submit" className="btn" disabled={pending}>
                    {pending ? 'Signing in…' : `Sign in as ${roleLabel}`}
                    <ArrowRight size={18} />
                  </button>
                </div>
              </form>
            </div>
          </div>

          <aside className="login-card__aside" aria-label={`${roleLabel} dashboard`}>
            <div className="login-card__motion">
              <video
                ref={videoRef}
                src="/images/login-drive.mp4"
                width="450"
                height="290"
                muted
                loop
                playsInline
                aria-hidden="true"
                onPlay={() => setMotionPaused(false)}
                onPause={() => setMotionPaused(true)}
              />
              <button type="button" className="login-card__motion-toggle" onClick={toggleMotion}>
                {motionPaused ? 'Play animation' : 'Pause animation'}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
