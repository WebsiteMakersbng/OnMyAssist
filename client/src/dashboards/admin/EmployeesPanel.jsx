import {t, useLocale, localeBcp47 } from '../../i18n.js';
import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import EmptyState from '../../components/EmptyState.jsx';
import LoadingState from '../../components/LoadingState.jsx';

function AreaSelect({ id, value, areas, onChange }) {
  useLocale();
  return (
    <div className="field">
      <label htmlFor={id}>{t('review.area')}</label>
      <select id={id} value={value} onChange={onChange}>
        <option value="">{t('adminOverview.noArea')}</option>
        {areas.map((area) => (
          <option key={area.id} value={area.id}>
            {area.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function VerificationSelect({ id, value, onChange }) {
  useLocale();
  return (
    <div className="field">
      <label htmlFor={id}>{t('employees.verificationStatus')}</label>
      <select id={id} value={value} onChange={onChange}>
        <option value="pending">{t('empOverview.pendingWord')}</option>
        <option value="verified">{t('empOverview.verified')}</option>
        <option value="rejected">{t('profile.rejected')}</option>
      </select>
    </div>
  );
}

const VERIFICATION_LABELS = { pending: t('empOverview.pendingWord'), verified: t('empOverview.verified'), rejected: t('profile.rejected') };

function ServiceSelect({ id, services, value, onChange, error, currentService }) {
  useLocale();
  const showCurrent = currentService && !services.some((service) => service.id === currentService.id);
  return (
    <div className="field" data-invalid={Boolean(error)}>
      <label htmlFor={id}>{t('booking.service')}</label>
      <select id={id} value={value} onChange={onChange} required
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
        <option value="">{services.length || showCurrent ? t('employees.chooseService') : t('employees.noServices')}</option>
        {showCurrent && <option value={currentService.id}>{currentService.name} (current)</option>}
        {services.map((service) => (
          <option key={service.id} value={service.id}>
            {service.name}{!service.isActive && ' (inactive)'}
          </option>
        ))}
      </select>
      {error && <p className="field__error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}

function AddEmployeeForm({ areas, services, token, onAdded, onCancel }) {
  useLocale();
  const blank = {
    displayName: '', loginEmail: '', loginMobile: '', password: '', phone: '', areaId: '', serviceId: '',
    licenceNumber: '', verificationStatus: 'pending'
  };
  const [draft, setDraft] = useState(blank);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const invalid = (key) => (errors[key] ? 'true' : 'false');

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const { displayName, password, serviceId } = draft;
      const payload = {
        displayName, password,
        loginEmail: draft.loginEmail, loginMobile: draft.loginMobile,
        serviceIds: serviceId ? [Number(serviceId)] : []
      };
      if (draft.phone) payload.phone = draft.phone;
      if (draft.licenceNumber) payload.licenceNumber = draft.licenceNumber;
      payload.verificationStatus = draft.verificationStatus;
      if (draft.areaId) payload.areaId = Number(draft.areaId);
      const data = await api('/admin/employees', { method: 'POST', token, body: JSON.stringify(payload) });
      onAdded(data.employee);
      setDraft(blank);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? t('booking.checkHighlightedFields') : saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor" onSubmit={handleSubmit} noValidate>
      <h3>{t('employees.addDriver')}</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="form__row">
        <div className="field" data-invalid={invalid('displayName')}>
          <label htmlFor="emp-name">{t('register.fullName')}</label>
          <input id="emp-name" value={draft.displayName} onChange={set('displayName')} required />
          {errors.displayName && <p className="field__error">{errors.displayName}</p>}
        </div>
        <div className="field" data-invalid={invalid('loginEmail')}>
          <label htmlFor="emp-login-email">{t('employees.loginEmail')}</label>
          <input id="emp-login-email" type="email" autoComplete="off" value={draft.loginEmail} onChange={set('loginEmail')} />
          {errors.loginEmail && <p className="field__error">{errors.loginEmail}</p>}
        </div>
      </div>
      <div className="form__row">
        <div className="field" data-invalid={invalid('loginMobile')}>
          <label htmlFor="emp-login-mobile">{t('employees.loginMobile')}</label>
          <input id="emp-login-mobile" type="tel" autoComplete="off" value={draft.loginMobile} onChange={set('loginMobile')} />
          {errors.loginMobile && <p className="field__error">{errors.loginMobile}</p>}
        </div>
        <div className="field" data-invalid={invalid('password')}>
          <label htmlFor="emp-password">{t('login.password')}</label>
          <input id="emp-password" type="password" autoComplete="new-password" value={draft.password} onChange={set('password')} required />
          {errors.password && <p className="field__error">{errors.password}</p>}
        </div>
      </div>
      <div className="form__row">
        <div className="field" data-invalid={invalid('phone')}>
          <label htmlFor="emp-phone">
            {t('contact.phone')} <span className="hint">{t('common.optional')}</span>
          </label>
          <input id="emp-phone" value={draft.phone} onChange={set('phone')} />
          {errors.phone && <p className="field__error">{errors.phone}</p>}
        </div>
        <div className="field" data-invalid={invalid('licenceNumber')}>
          <label htmlFor="emp-licence">{t('profile.licenceNumber')} <span className="hint">{t('common.optional')}</span></label>
          <input id="emp-licence" value={draft.licenceNumber} onChange={set('licenceNumber')} maxLength={64} />
          {errors.licenceNumber && <p className="field__error">{errors.licenceNumber}</p>}
        </div>
      </div>
      <VerificationSelect id="emp-verification" value={draft.verificationStatus} onChange={set('verificationStatus')} />
      <AreaSelect id="emp-area" value={draft.areaId} areas={areas} onChange={set('areaId')} />
      <ServiceSelect
        id="emp-service"
        services={services}
        value={draft.serviceId}
        onChange={set('serviceId')}
        error={errors.serviceIds}
      />
      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? t('profile.saving') : t('employees.createDriver')}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

function EditEmployeeForm({ employee, areas, services, token, onSaved, onCancel }) {
  useLocale();
  const currentService = employee.services?.length === 1 ? employee.services[0] : null;
  const [draft, setDraft] = useState({
    displayName: employee.displayName,
    loginEmail: employee.loginEmail || '',
    loginMobile: employee.loginMobile || '',
    phone: employee.phone || '',
    areaId: employee.area ? String(employee.area.id) : '',
    serviceId: currentService ? String(currentService.id) : '',
    isActive: employee.isActive,
    password: '',
    licenceNumber: employee.licenceNumber || '',
    verificationStatus: employee.verificationStatus || 'pending'
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const invalid = (key) => (errors[key] ? 'true' : 'false');

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setErrors({});
    try {
      const payload = {
        displayName: draft.displayName,
        loginEmail: draft.loginEmail,
        loginMobile: draft.loginMobile,
        phone: draft.phone,
        areaId: draft.areaId ? Number(draft.areaId) : null,
        serviceIds: draft.serviceId ? [Number(draft.serviceId)] : [],
        isActive: draft.isActive,
        licenceNumber: draft.licenceNumber,
        verificationStatus: draft.verificationStatus
      };
      if (draft.password) payload.password = draft.password;
      const data = await api(`/admin/employees/${employee.id}`, {
        method: 'PUT',
        token,
        body: JSON.stringify(payload)
      });
      onSaved(data.employee);
    } catch (saveError) {
      setErrors(saveError.details || {});
      setError(saveError.message === 'Validation failed' ? t('booking.checkHighlightedFields') : saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor" onSubmit={handleSubmit} noValidate>
      <h3>Edit {employee.displayName}</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="form__row">
        <div className="field" data-invalid={invalid('displayName')}>
          <label htmlFor={`emp-${employee.id}-name`}>{t('register.fullName')}</label>
          <input id={`emp-${employee.id}-name`} value={draft.displayName} onChange={set('displayName')} required />
          {errors.displayName && <p className="field__error">{errors.displayName}</p>}
        </div>
        <div className="field" data-invalid={invalid('phone')}>
          <label htmlFor={`emp-${employee.id}-phone`}>{t('contact.phone')}</label>
          <input id={`emp-${employee.id}-phone`} value={draft.phone} onChange={set('phone')} />
          {errors.phone && <p className="field__error">{errors.phone}</p>}
        </div>
      </div>
      <div className="form__row">
        <div className="field" data-invalid={invalid('loginEmail')}>
          <label htmlFor={`emp-${employee.id}-login-email`}>{t('employees.loginEmail')}</label>
          <input id={`emp-${employee.id}-login-email`} type="email" autoComplete="off" value={draft.loginEmail} onChange={set('loginEmail')} />
          {errors.loginEmail && <p className="field__error">{errors.loginEmail}</p>}
        </div>
        <div className="field" data-invalid={invalid('loginMobile')}>
          <label htmlFor={`emp-${employee.id}-login-mobile`}>{t('employees.loginMobile')}</label>
          <input id={`emp-${employee.id}-login-mobile`} type="tel" autoComplete="off" value={draft.loginMobile} onChange={set('loginMobile')} />
          {errors.loginMobile && <p className="field__error">{errors.loginMobile}</p>}
        </div>
      </div>
      <div className="field" data-invalid={invalid('licenceNumber')}>
        <label htmlFor={`emp-${employee.id}-licence`}>{t('profile.licenceNumber')}</label>
        <input id={`emp-${employee.id}-licence`} value={draft.licenceNumber} onChange={set('licenceNumber')} maxLength={64} />
        {errors.licenceNumber && <p className="field__error">{errors.licenceNumber}</p>}
      </div>
      <VerificationSelect id={`emp-${employee.id}-verification`} value={draft.verificationStatus} onChange={set('verificationStatus')} />
      <AreaSelect id={`emp-${employee.id}-area`} value={draft.areaId} areas={areas} onChange={set('areaId')} />
      <ServiceSelect
        id={`emp-${employee.id}-service`}
        services={services}
        value={draft.serviceId}
        onChange={set('serviceId')}
        currentService={currentService}
        error={errors.serviceIds}
      />
      <div className="field" data-invalid={invalid('password')}>
        <label htmlFor={`emp-${employee.id}-password`}>
          {t('login.newPassword')} <span className="hint">{t('employees.leaveBlankHint')}</span>
        </label>
        <input id={`emp-${employee.id}-password`} type="password" autoComplete="new-password" value={draft.password} onChange={set('password')} />
        {errors.password && <p className="field__error">{errors.password}</p>}
      </div>
      <label className="check">
        <input type="checkbox" checked={draft.isActive} onChange={set('isActive')} />
        {t('employees.accountActive')}
      </label>
      <div className="form__submit">
        <button type="submit" className="btn" disabled={saving}>
          {saving ? t('profile.saving') : t('common.saveChanges')}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

// Manage employees: list with job load, add form, and inline edit.
export default function EmployeesPanel({ token, monitor }) {
  useLocale();
  const { employees, employeesLoaded, replaceEmployee } = monitor;
  const [areas, setAreas] = useState([]);
  const [services, setServices] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    Promise.all([api('/admin/areas', options), api('/admin/services', options)])
      .then(([areaData, serviceData]) => {
        if (controller.signal.aborted) return;
        setAreas(areaData.areas);
        setServices(serviceData.services);
      })
      .catch((loadError) => {
        if (!controller.signal.aborted) setError(loadError.message);
      });
    return () => controller.abort();
  }, [token]);

  function handleSaved(employee) {
    replaceEmployee(employee);
    setEditingId(null);
    setAdding(false);
  }

  const isReady = employeesLoaded && services !== null;
  const panelError = error || monitor.error;
  const visible = employees.filter((employee) =>
    (!areaFilter || String(employee.area?.id ?? '') === areaFilter) &&
    [employee.displayName, employee.username, employee.phone, employee.loginEmail, employee.loginMobile].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase()))
  );

  return (
    <section className="dash-section">
      <div className="dash-section__head">
        <h2>{adding ? t('employees.newDriver') : editingId ? t('employees.driverDetails') : t('employees.roster')}</h2>
        {isReady && !adding && !editingId && (
          <button type="button" className="btn btn--small" onClick={() => setAdding(true)}>
            {t('employees.addDriver')}
          </button>
        )}
      </div>

      {panelError && (
        <p className="alert" role="alert">
          {panelError}
        </p>
      )}

      {adding && <AddEmployeeForm areas={areas} services={services} token={token} onAdded={handleSaved} onCancel={() => setAdding(false)} />}
      {editingId && employeesLoaded && (
        <EditEmployeeForm
          key={editingId}
          employee={employees.find((item) => item.id === editingId)}
          areas={areas}
          services={services}
          token={token}
          onSaved={handleSaved}
          onCancel={() => setEditingId(null)}
        />
      )}

      {!isReady && !panelError && <LoadingState label={t('employees.loading')} />}

      {employeesLoaded && employees.length > 0 && !adding && !editingId && (
        <div className="dispatch-tools roster-tools">
          <label>{t('assign.searchDrivers')}
            <input type="search" placeholder={t('employees.searchPlaceholder')} value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <label>{t('employees.serviceArea')}
            <select value={areaFilter} onChange={(event) => setAreaFilter(event.target.value)}>
              <option value="">{t('avail.allAreas')}</option>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {employeesLoaded && !adding && !editingId && (
        visible.length ? <ul className="emp-list">
          {visible.map((employee) => (
            <li key={employee.id} className="emp-row">
              <div className="emp-row__top">
                <strong>{employee.displayName}</strong>
                <span className={`badge ${employee.isActive ? 'badge--confirmed' : 'badge--inactive'}`}>
                  {employee.isActive ? t('avail.online') : t('avail.inactive')}
                </span>
                <span className={`badge badge--${employee.verificationStatus === 'verified' ? 'confirmed' : employee.verificationStatus === 'rejected' ? t('charts.cancelledLower') : 'new'}`}>
                  {VERIFICATION_LABELS[employee.verificationStatus] || t('empOverview.pendingWord')}
                </span>
              </div>
              <p className="muted emp-row__meta">
                @{employee.username} · {employee.area ? employee.area.name : t('adminOverview.noArea')}
                {employee.phone ? ` · ${employee.phone}` : ''} · {employee.pendingJobs} pending ·{' '}
                {employee.activeJobs} active
                {employee.licenceNumber ? ` · ${t('employees.licencePrefix')} ${employee.licenceNumber}` : ''}
              </p>
              <p className="muted emp-row__meta">
                {employee.stats?.completedCount ?? 0} completed · {employee.stats?.declinedCount ?? 0} declined
                {employee.stats?.acceptanceRate != null ? ` · ${Math.round(employee.stats.acceptanceRate * 100)}% ${t('employees.acceptanceWord')}` : ''}
                {' · '}{t('empOverview.payoutPaid')} ₹{Number(employee.stats?.payoutPaidTotal ?? 0).toLocaleString(localeBcp47())}
              </p>
              <p className="muted emp-row__meta">
                {employee.services?.length
                  ? employee.services.map((service) => `${service.name} (${!service.isActive ? t('employees.inactiveLower') : employee.isActive && service.isOnline ? t('employees.onlineLower') : t('employees.offlineLower')})`).join(' · ')
                  : t('employees.noEligibleServices')}
              </p>
              <div className="emp-row__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => setEditingId(employee.id)}
                  disabled={!isReady}
                >
                  {t('common.edit')}
                </button>
              </div>
            </li>
          ))}
        </ul> : (employees.length ? (
          <EmptyState
            title={t('employees.noMatch')}
            guidance={t('employees.noMatchText')}
            actionLabel={t('common.clearFilters')}
            onAction={() => { setSearch(''); setAreaFilter(''); }}
          />
        ) : (
          <EmptyState
            title={t('employees.noneYet')}
            guidance={t('employees.noneText')}
            actionLabel={t('employees.addDriver')}
            onAction={() => setAdding(true)}
          />
        ))
      )}
    </section>
  );
}
