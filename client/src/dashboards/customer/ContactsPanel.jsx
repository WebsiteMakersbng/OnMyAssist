import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { RIDER_CITY_MAX_LENGTH } from '../../../../shared/driver-trip.mjs';
import { validateContactForm } from '../../components/booking/riderDraft.js';
import { Edit, Phone, Pin, Plus, Search, Trash } from '../../components/Icons.jsx';
import {
  clearSectionQueryParams,
  CONTACT_PARAM_KEYS,
  CONTACT_SORT_OPTIONS,
  filterAndSortContacts,
  initialsOf,
  parseContactFilters
} from './customerUtils.js';

function emptyForm() {
  return { name: '', phone: '', city: '' };
}

function ContactFormFields({ idPrefix, values, errors, onChange }) {
  return (
    <div className="customer-contact-form__grid">
      <div className="field" data-invalid={Boolean(errors.name)}>
        <label htmlFor={`${idPrefix}-name`}>Contact name</label>
        <input
          id={`${idPrefix}-name`}
          value={values.name}
          maxLength={120}
          autoComplete="off"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? `${idPrefix}-name-error` : undefined}
          onChange={(event) => onChange('name', event.target.value)}
        />
        {errors.name && <p className="field__error" id={`${idPrefix}-name-error`}>{errors.name}</p>}
      </div>
      <div className="field" data-invalid={Boolean(errors.phone)}>
        <label htmlFor={`${idPrefix}-phone`}>Mobile number</label>
        <input
          id={`${idPrefix}-phone`}
          type="tel"
          maxLength={20}
          value={values.phone}
          autoComplete="off"
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={errors.phone ? `${idPrefix}-phone-error` : undefined}
          onChange={(event) => onChange('phone', event.target.value)}
        />
        {errors.phone && <p className="field__error" id={`${idPrefix}-phone-error`}>{errors.phone}</p>}
      </div>
      <div className="field" data-invalid={Boolean(errors.city)}>
        <label htmlFor={`${idPrefix}-city`}>City</label>
        <input
          id={`${idPrefix}-city`}
          maxLength={RIDER_CITY_MAX_LENGTH}
          value={values.city}
          autoComplete="address-level2"
          aria-invalid={Boolean(errors.city)}
          aria-describedby={errors.city ? `${idPrefix}-city-error` : undefined}
          onChange={(event) => onChange('city', event.target.value)}
        />
        {errors.city && <p className="field__error" id={`${idPrefix}-city-error`}>{errors.city}</p>}
      </div>
    </div>
  );
}

export default function ContactsPanel({ contactsState }) {
  const baseId = useId();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { contacts, loading, failed, errorMessage, busy, refresh, save, update, remove } = contactsState;

  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(emptyForm);
  const [addErrors, setAddErrors] = useState({});
  const [addAlert, setAddAlert] = useState('');
  const addUuidRef = useRef(null);

  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(emptyForm);
  const [editErrors, setEditErrors] = useState({});
  const [editAlert, setEditAlert] = useState('');

  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [removeAlert, setRemoveAlert] = useState('');
  const [liveStatus, setLiveStatus] = useState('');

  const addButtonRef = useRef(null);
  const editButtonRefs = useRef(new Map());
  const addNameRef = useRef(null);

  // Refresh on visit and when the browser window regains focus without touching open dirty forms.
  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const filters = parseContactFilters(params);
  const { contacts: visibleContacts, cityOptions } = filterAndSortContacts(contacts, filters);

  function applyParams(next) {
    const search = next.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
      { replace: true, state: location.state }
    );
  }

  function changeParam(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    applyParams(next);
  }

  function resetFilters() {
    const { next } = clearSectionQueryParams(params, CONTACT_PARAM_KEYS);
    applyParams(next);
  }

  function openAddForm() {
    setAddOpen(true);
    setAddForm(emptyForm());
    setAddErrors({});
    setAddAlert('');
    addUuidRef.current = null;
    window.requestAnimationFrame(() => document.getElementById(`${baseId}-add-name`)?.focus());
  }

  function cancelAddForm() {
    setAddOpen(false);
    setAddForm(emptyForm());
    setAddErrors({});
    setAddAlert('');
    addUuidRef.current = null;
    window.requestAnimationFrame(() => addButtonRef.current?.focus());
  }

  async function submitAdd(event) {
    event.preventDefault();
    if (busy) return;
    const found = validateContactForm(addForm);
    setAddErrors(found);
    if (Object.keys(found).length) return;
    addUuidRef.current ??= crypto.randomUUID();
    setAddAlert('');
    setLiveStatus('');
    try {
      const saved = await save({ ...addForm }, { id: addUuidRef.current });
      if (!saved) return;
      addUuidRef.current = null;
      setAddOpen(false);
      setAddForm(emptyForm());
      setAddErrors({});
      const hiddenByFilter = filterAndSortContacts([saved], filters).contacts.length === 0;
      setLiveStatus(
        hiddenByFilter
          ? `${saved.name} was saved to your contacts. Current filters hide this contact.`
          : `${saved.name} was saved to your contacts.`
      );
      window.requestAnimationFrame(() => addButtonRef.current?.focus());
    } catch (failure) {
      if (failure.status === 400 && failure.details) {
        const { id: idError, ...fieldErrors } = failure.details;
        setAddErrors(fieldErrors);
        setAddAlert(idError || failure.message);
      } else if (failure.code === 'trip_contact_conflict' || failure.code === 'trip_contact_removed') {
        addUuidRef.current = null;
        setAddAlert(
          failure.code === 'trip_contact_removed'
            ? 'This contact was removed. Your list has been refreshed so you can try again.'
            : 'This contact conflicted with another entry. Check your list and try saving again.'
        );
        refresh();
      } else {
        setAddAlert(failure.message);
      }
    }
  }

  function startEdit(contact) {
    setEditingId(contact.id);
    setEditForm({ name: contact.name, phone: contact.phone, city: contact.city });
    setEditErrors({});
    setEditAlert('');
    setConfirmRemoveId(null);
    setRemoveAlert('');
    window.requestAnimationFrame(() => document.getElementById(`${baseId}-edit-${contact.id}-name`)?.focus());
  }

  function cancelEdit() {
    const targetId = editingId;
    setEditingId(null);
    setEditForm(emptyForm());
    setEditErrors({});
    setEditAlert('');
    window.requestAnimationFrame(() => {
      const button = targetId ? editButtonRefs.current.get(targetId) : null;
      (button ?? addButtonRef.current)?.focus();
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    if (busy || !editingId) return;
    const found = validateContactForm(editForm);
    setEditErrors(found);
    if (Object.keys(found).length) return;
    const targetId = editingId;
    setEditAlert('');
    setLiveStatus('');
    try {
      const updated = await update(targetId, { ...editForm });
      if (!updated) return;
      setEditingId(null);
      setEditForm(emptyForm());
      setEditErrors({});
      const hiddenByFilter = filterAndSortContacts([updated], filters).contacts.length === 0;
      setLiveStatus(
        hiddenByFilter
          ? `${updated.name} was updated. Current filters hide this contact.`
          : `${updated.name} was updated.`
      );
      window.requestAnimationFrame(() => {
        const button = editButtonRefs.current.get(updated.id);
        (button ?? addButtonRef.current)?.focus();
      });
    } catch (failure) {
      if (failure.status === 400 && failure.details) {
        const { id: idError, ...fieldErrors } = failure.details;
        setEditErrors(fieldErrors);
        setEditAlert(idError || failure.message);
      } else if (failure.code === 'trip_contact_removed' || failure.status === 404 || failure.code === 'trip_contact_conflict') {
        setEditAlert(
          failure.code === 'trip_contact_removed' || failure.status === 404
            ? 'This contact was removed elsewhere. Your saved contact list has been refreshed.'
            : failure.message
        );
        refresh();
      } else {
        setEditAlert(failure.message);
      }
    }
  }

  async function confirmRemove(contact) {
    if (busy) return;
    setRemoveAlert('');
    setLiveStatus('');
    try {
      const removed = await remove(contact.id);
      if (!removed) return;
      setConfirmRemoveId(null);
      if (editingId === contact.id) {
        setEditingId(null);
        setEditForm(emptyForm());
        setEditErrors({});
        setEditAlert('');
      }
      setLiveStatus(`${contact.name} was removed from your contacts.`);
      window.requestAnimationFrame(() => addButtonRef.current?.focus());
    } catch (failure) {
      setRemoveAlert(failure.message);
    }
  }

  const initialError = contacts === null && failed;
  const staleFailed = contacts !== null && failed;
  const editingDetached = Boolean(
    editingId && contacts && !visibleContacts.some((contact) => contact.id === editingId)
  );

  return (
    <section className="dash-section customer-subpage" aria-busy={loading}>
      <div className="admin-panel__head">
        <div>
          <h2>Saved contacts</h2>
          <p>Editing a contact updates future bookings and leaves past trips unchanged.</p>
        </div>
        <div className="customer-contacts__head-actions">
          {filters.hasActiveFilters && (
            <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
              Reset filters
            </button>
          )}
          {!addOpen && (
            <button
              type="button"
              ref={addButtonRef}
              className="btn btn--small"
              disabled={busy}
              onClick={openAddForm}
            >
              <Plus size={15} /> Add contact
            </button>
          )}
        </div>
      </div>

      <p className="customer-live-status" role="status" aria-live="polite">
        {liveStatus}
      </p>

      {staleFailed && (
        <div className="dashboard-feedback customer-stale-notice">
          <p className="alert" role="alert">
            {errorMessage || 'Could not refresh contacts. Showing your last loaded contacts.'}
          </p>
          <button type="button" className="btn btn--ghost btn--small" onClick={refresh}>Try again</button>
        </div>
      )}

      {addOpen && (
        <form className="builder customer-contact-form" onSubmit={submitAdd} noValidate>
          <div className="customer-contact-form__head">
            <h3>Add a contact</h3>
            <p className="hint">Saved contacts are ready to choose in your future Driver Assist bookings.</p>
          </div>
          {addAlert && <p className="alert" role="alert">{addAlert}</p>}
          <ContactFormFields
            idPrefix={`${baseId}-add`}
            values={addForm}
            errors={addErrors}
            onChange={(field, value) => {
              setAddForm((prev) => ({ ...prev, [field]: value }));
              setAddErrors((prev) => ({ ...prev, [field]: '' }));
            }}
          />
          <div className="rider-fields__actions">
            <button type="submit" ref={addNameRef} className="btn btn--small" disabled={busy}>
              {busy ? 'Saving…' : 'Save contact'}
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={cancelAddForm}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {initialError && (
        <div className="dashboard-feedback">
          <p className="alert" role="alert">{errorMessage || 'Could not load your saved trip contacts.'}</p>
          <button type="button" className="btn btn--ghost btn--small" onClick={refresh}>Try again</button>
        </div>
      )}

      {loading && (
        <p className="loading-note" role="status">Loading your saved trip contacts…</p>
      )}

      {contacts && (
        <>
          <div className="dispatch-tools customer-toolbar">
            <label>
              Search contacts
              <span className="customer-search-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={filters.qRaw}
                  placeholder="Name, mobile, or city"
                  onChange={(event) => changeParam('q', event.target.value.trim() ? event.target.value : '')}
                />
              </span>
            </label>
            <label>
              City
              <select
                value={filters.cityKey}
                onChange={(event) => changeParam('city', event.target.value)}
              >
                <option value="">All cities</option>
                {cityOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label>
              Sort by
              <select
                value={filters.sort}
                onChange={(event) => changeParam('sort', event.target.value === 'name_asc' ? '' : event.target.value)}
              >
                {CONTACT_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          {editingDetached && (
            <form className="builder customer-contact-form" onSubmit={submitEdit} noValidate>
              <div className="customer-contact-form__head">
                <h3>Edit contact</h3>
                <p className="hint">Your unsaved edits stay open until you save or cancel.</p>
              </div>
              {editAlert && <p className="alert" role="alert">{editAlert}</p>}
              <ContactFormFields
                idPrefix={`${baseId}-edit-${editingId}`}
                values={editForm}
                errors={editErrors}
                onChange={(field, value) => {
                  setEditForm((prev) => ({ ...prev, [field]: value }));
                  setEditErrors((prev) => ({ ...prev, [field]: '' }));
                }}
              />
              <div className="rider-fields__actions">
                <button type="submit" className="btn btn--small" disabled={busy}>
                  {busy ? 'Saving…' : 'Save changes'}
                </button>
                <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={cancelEdit}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {contacts.length === 0 && !filters.hasActiveFilters ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">
                No saved trip contacts yet. Add riders you book for so their details stay ready for future bookings.
              </p>
              {!addOpen && (
                <button type="button" className="btn btn--small" disabled={busy} onClick={openAddForm}>
                  <Plus size={15} /> Add your first contact
                </button>
              )}
            </div>
          ) : visibleContacts.length === 0 ? (
            <div className="customer-empty-card">
              <p className="dashboard-empty">No saved contacts match these filters.</p>
              <button type="button" className="btn btn--ghost btn--small" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <ul className="customer-contacts">
              {visibleContacts.map((contact) => {
                const isEditing = editingId === contact.id;
                const isRemoving = confirmRemoveId === contact.id;
                return (
                  <li key={contact.id} className="customer-booking customer-contact-card">
                    {isEditing ? (
                      <form className="customer-contact-form customer-contact-form--inline" onSubmit={submitEdit} noValidate>
                        <h3>Edit {contact.name}</h3>
                        {editAlert && <p className="alert" role="alert">{editAlert}</p>}
                        <ContactFormFields
                          idPrefix={`${baseId}-edit-${contact.id}`}
                          values={editForm}
                          errors={editErrors}
                          onChange={(field, value) => {
                            setEditForm((prev) => ({ ...prev, [field]: value }));
                            setEditErrors((prev) => ({ ...prev, [field]: '' }));
                          }}
                        />
                        <div className="rider-fields__actions">
                          <button type="submit" className="btn btn--small" disabled={busy}>
                            {busy ? 'Saving…' : 'Save changes'}
                          </button>
                          <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={cancelEdit}>
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="customer-contact-card__head">
                          <div className="customer-contact-card__identity">
                            <span className="customer-avatar-chip customer-avatar-chip--card" aria-hidden="true">
                              {initialsOf(contact.name)}
                            </span>
                            <h3>{contact.name}</h3>
                          </div>
                          <span className="customer-contact-card__city">
                            <Pin size={14} /> {contact.city}
                          </span>
                        </div>
                        <p className="customer-contact-card__phone">
                          <Phone size={14} />
                          <a className="text-link" href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>
                            {contact.phone}
                          </a>
                        </p>
                        {isRemoving ? (
                          <div className="dashboard-confirm" role="group" aria-labelledby={`${baseId}-remove-${contact.id}`}>
                            <p id={`${baseId}-remove-${contact.id}`}>
                              Remove {contact.name} from your saved contacts? Existing bookings keep their rider details.
                            </p>
                            {removeAlert && <p className="alert" role="alert">{removeAlert}</p>}
                            <div className="request__actions">
                              <button
                                type="button"
                                className="btn btn--danger btn--small"
                                disabled={busy}
                                onClick={() => confirmRemove(contact)}
                              >
                                {busy ? 'Removing…' : 'Confirm remove'}
                              </button>
                              <button
                                type="button"
                                className="btn btn--ghost btn--small"
                                disabled={busy}
                                onClick={() => {
                                  setConfirmRemoveId(null);
                                  setRemoveAlert('');
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="request__actions">
                            <button
                              type="button"
                              ref={(element) => {
                                if (element) editButtonRefs.current.set(contact.id, element);
                                else editButtonRefs.current.delete(contact.id);
                              }}
                              className="btn btn--ghost btn--small"
                              disabled={busy}
                              onClick={() => startEdit(contact)}
                            >
                              <Edit size={15} /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--small btn--danger"
                              disabled={busy}
                              onClick={() => {
                                setConfirmRemoveId(contact.id);
                                setRemoveAlert('');
                              }}
                            >
                              <Trash size={15} /> Remove
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
