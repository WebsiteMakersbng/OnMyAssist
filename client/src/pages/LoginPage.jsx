import { useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { DEMO_ACCOUNTS } from '../auth/demoAccounts.js';

const ROLES = [
  { id: 'customer', label: 'Customer' },
  { id: 'employee', label: 'Employee' },
  { id: 'admin', label: 'Admin' }
];

const ROLE_COPY = {
  customer:
    'Book vetted professionals and home help for the days you need an extra pair of hands.',
  employee: 'See the jobs the office assigns to you, accept them, and mark them done.',
  admin: 'Review enquiries, keep the service ledger current, and watch the roster from one desk.'
};

export default function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { token, user, signIn } = useAuth();
  const requestedRole = searchParams.get('role');
  const role = ROLES.some((entry) => entry.id === requestedRole) ? requestedRole : 'customer';
  const roleLabel = ROLES.find((entry) => entry.id === role).label;
  const [form, setForm] = useState(() => ({ ...DEMO_ACCOUNTS[role] }));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const tabRefs = useRef({});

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
        body: JSON.stringify({ role, username: form.username, password: form.password })
      });
      signIn({ token: result.token, user: result.user });
      navigate(`/dashboard/${result.user.role}`, { replace: true });
    } catch (submitError) {
      setError(submitError.details ? Object.values(submitError.details)[0] : submitError.message);
      setPending(false);
    }
  }

  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>Sign in to OnMyAssist.</h1>
          <p>
            One door, three roles. Pick the tab that matches your account — customers book help,
            employees take on jobs, admins keep the desk.
          </p>
        </header>

        <div className="auth">
          <div className="auth__form">
            <div className="tabs" role="tablist" aria-label="Sign in as" onKeyDown={handleTabKeys}>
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
                  className="tab"
                  onClick={() => selectRole(entry.id)}
                >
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
                  <label htmlFor="username">Username</label>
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

                <div className="form__submit">
                  <button type="submit" className="btn" disabled={pending}>
                    {pending ? 'Signing in…' : `Sign in as ${roleLabel}`}
                  </button>
                </div>
              </form>
            </div>
          </div>

          <aside className="auth__aside">
            <h2>{roleLabel} sign-in.</h2>
            <p>{ROLE_COPY[role]}</p>
          </aside>
        </div>
      </div>
    </div>
  );
}
