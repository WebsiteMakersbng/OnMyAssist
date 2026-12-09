import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { byContactNameAscThenId } from '../../dashboards/customer/customerUtils.js';

function ownerKeyOf(token, customerId) {
  return token && customerId != null ? `${token}:${customerId}` : null;
}

function isAuthError(error) {
  return error?.status === 401 || (error?.status === 403 && error?.code === 'booking_account_changed');
}

// Saved trip contacts for the verified customer. Every request carries the
// account and token it started under, and returned state is gated synchronously
// by { token, customerId } so another account's rows never flash on switch.
export function useTripContacts({ token, customerId, enabled = true, onAuthError } = {}) {
  const usable = Boolean(enabled && token && customerId != null);
  const currentOwnerKey = usable ? ownerKeyOf(token, customerId) : null;

  const [state, setState] = useState({ ownerKey: null, contacts: null, error: false, errorMessage: '' });
  const [busyState, setBusyState] = useState({ ownerKey: null, active: false });
  const [newsState, setNewsState] = useState({ ownerKey: null, text: '' });
  const [removedState, setRemovedState] = useState({ ownerKey: null, text: '' });
  const [outcomeState, setOutcomeState] = useState({ ownerKey: null, value: null });

  const epoch = useRef(0);
  const account = useRef(null);
  const run = useRef(null);
  const latestList = useRef(0);
  const mutationInFlight = useRef(false);
  const onAuthErrorRef = useRef(onAuthError);
  onAuthErrorRef.current = onAuthError;

  useEffect(() => {
    const next = usable ? { token, id: customerId, key: currentOwnerKey } : null;
    if (account.current?.key === next?.key) return;
    account.current = next;
    epoch.current += 1;
    latestList.current += 1;
    run.current = null;
    mutationInFlight.current = false;
    setState({ ownerKey: next?.key ?? null, contacts: null, error: false, errorMessage: '' });
    setBusyState({ ownerKey: next?.key ?? null, active: false });
    setNewsState({ ownerKey: next?.key ?? null, text: '' });
    setRemovedState({ ownerKey: next?.key ?? null, text: '' });
    setOutcomeState({ ownerKey: next?.key ?? null, value: null });
  }, [usable, token, customerId, currentOwnerKey]);

  const sameAccount = (owner) => account.current?.key === owner.key;
  const belongs = (owner, epochAtStart) => sameAccount(owner) && epoch.current === epochAtStart;

  const load = useCallback(() => {
    if (!account.current) return Promise.resolve(null);
    const owner = account.current;
    const epochAtStart = epoch.current;
    const mine = ++latestList.current;
    return api('/customer/trip-contacts', {
      token: owner.token,
      headers: { 'X-Booking-Customer-Id': String(owner.id) }
    })
      .then((data) => {
        if (!belongs(owner, epochAtStart) || mine !== latestList.current) return null;
        const contacts = data.contacts ?? [];
        setState({ ownerKey: owner.key, contacts, error: false, errorMessage: '' });
        return contacts;
      })
      .catch((loadError) => {
        if (!sameAccount(owner) || mine !== latestList.current) return null;
        if (isAuthError(loadError)) {
          onAuthErrorRef.current?.(loadError);
          return null;
        }
        if (!belongs(owner, epochAtStart)) return null;
        setState((current) => ({
          ownerKey: owner.key,
          contacts: current.ownerKey === owner.key ? current.contacts : null,
          error: true,
          errorMessage: loadError.message || 'Could not load your saved trip contacts.'
        }));
        return null;
      });
  }, []);

  // Overlapping refreshes share one request.
  const refresh = useCallback(() => {
    if (run.current) return run.current;
    const promise = load().finally(() => {
      if (run.current === promise) run.current = null;
    });
    run.current = promise;
    return promise;
  }, [load]);

  useEffect(() => {
    if (!usable || !account.current) return;
    refresh();
  }, [usable, token, customerId, refresh]);

  async function save(values, { id }) {
    const owner = account.current;
    if (!owner) throw new Error('Sign in again to save this contact.');
    if (mutationInFlight.current) return null;
    const epochAtStart = epoch.current;
    mutationInFlight.current = true;
    setBusyState({ ownerKey: owner.key, active: true });
    setNewsState({ ownerKey: owner.key, text: '' });
    setRemovedState({ ownerKey: owner.key, text: '' });
    setOutcomeState({ ownerKey: owner.key, value: null });
    try {
      const result = await api('/customer/trip-contacts', {
        method: 'POST',
        token: owner.token,
        headers: { 'X-Booking-Customer-Id': String(owner.id) },
        body: JSON.stringify({ id, ...values })
      });
      if (!belongs(owner, epochAtStart)) return null;
      // A confirmed save wins over any list request already in flight.
      epoch.current += 1;
      latestList.current += 1;
      run.current = null;
      setState((current) => {
        const base = current.ownerKey === owner.key ? (current.contacts ?? []) : [];
        return {
          ownerKey: owner.key,
          error: false,
          errorMessage: '',
          contacts: [...base.filter(({ id: saved }) => saved !== result.contact.id), result.contact]
            .sort(byContactNameAscThenId)
        };
      });
      setNewsState({ ownerKey: owner.key, text: `${result.contact.name} was saved to your contacts.` });
      setOutcomeState({ ownerKey: owner.key, value: { contact: result.contact } });
      return result.contact;
    } catch (failure) {
      if (sameAccount(owner) && isAuthError(failure)) onAuthErrorRef.current?.(failure);
      throw failure;
    } finally {
      mutationInFlight.current = false;
      if (sameAccount(owner)) setBusyState({ ownerKey: owner.key, active: false });
    }
  }

  async function update(contactId, values) {
    const owner = account.current;
    if (!owner) throw new Error('Sign in again to update this contact.');
    if (mutationInFlight.current) return null;
    const epochAtStart = epoch.current;
    mutationInFlight.current = true;
    setBusyState({ ownerKey: owner.key, active: true });
    setNewsState({ ownerKey: owner.key, text: '' });
    setRemovedState({ ownerKey: owner.key, text: '' });
    setOutcomeState({ ownerKey: owner.key, value: null });
    try {
      const result = await api(`/customer/trip-contacts/${contactId}`, {
        method: 'PATCH',
        token: owner.token,
        headers: { 'X-Booking-Customer-Id': String(owner.id) },
        body: JSON.stringify(values)
      });
      if (!belongs(owner, epochAtStart)) return null;
      epoch.current += 1;
      latestList.current += 1;
      run.current = null;
      setState((current) => {
        const base = current.ownerKey === owner.key ? (current.contacts ?? []) : [];
        return {
          ownerKey: owner.key,
          error: false,
          errorMessage: '',
          contacts: [...base.filter(({ id: saved }) => saved !== result.contact.id), result.contact]
            .sort(byContactNameAscThenId)
        };
      });
      setNewsState({ ownerKey: owner.key, text: `${result.contact.name} was updated.` });
      setOutcomeState({ ownerKey: owner.key, value: { contact: result.contact } });
      return result.contact;
    } catch (failure) {
      if (sameAccount(owner) && isAuthError(failure)) onAuthErrorRef.current?.(failure);
      throw failure;
    } finally {
      mutationInFlight.current = false;
      if (sameAccount(owner)) setBusyState({ ownerKey: owner.key, active: false });
    }
  }

  async function remove(contactId) {
    const owner = account.current;
    if (!owner) throw new Error('Sign in again to remove this contact.');
    if (mutationInFlight.current) return false;
    const epochAtStart = epoch.current;
    mutationInFlight.current = true;
    setBusyState({ ownerKey: owner.key, active: true });
    setNewsState({ ownerKey: owner.key, text: '' });
    setRemovedState({ ownerKey: owner.key, text: '' });
    setOutcomeState({ ownerKey: owner.key, value: null });
    try {
      await api(`/customer/trip-contacts/${contactId}`, {
        method: 'DELETE',
        token: owner.token,
        headers: { 'X-Booking-Customer-Id': String(owner.id) }
      });
      if (!belongs(owner, epochAtStart)) return false;
      epoch.current += 1;
      latestList.current += 1;
      run.current = null;
      setState((current) => {
        const base = current.ownerKey === owner.key ? (current.contacts ?? []) : [];
        return {
          ownerKey: owner.key,
          error: false,
          errorMessage: '',
          contacts: base.filter(({ id }) => id !== contactId)
        };
      });
      setRemovedState({ ownerKey: owner.key, text: 'Contact removed.' });
      setOutcomeState({ ownerKey: owner.key, value: { removedId: contactId } });
      return true;
    } catch (failure) {
      if (sameAccount(owner) && isAuthError(failure)) onAuthErrorRef.current?.(failure);
      throw failure;
    } finally {
      mutationInFlight.current = false;
      if (sameAccount(owner)) setBusyState({ ownerKey: owner.key, active: false });
    }
  }

  const matched = usable && state.ownerKey === currentOwnerKey;
  const contacts = matched ? state.contacts : null;
  const failed = matched ? state.error : false;
  const errorMessage = matched ? state.errorMessage : '';

  return {
    contacts,
    loading: usable && contacts === null && !failed,
    failed,
    errorMessage,
    busy: usable && busyState.ownerKey === currentOwnerKey ? busyState.active : false,
    news: usable && newsState.ownerKey === currentOwnerKey ? newsState.text : '',
    removedNotice: usable && removedState.ownerKey === currentOwnerKey ? removedState.text : '',
    outcome: usable && outcomeState.ownerKey === currentOwnerKey ? outcomeState.value : null,
    clearOutcome: () => setOutcomeState({ ownerKey: currentOwnerKey, value: null }),
    clearNews: () => {
      setNewsState({ ownerKey: currentOwnerKey, text: '' });
      setRemovedState({ ownerKey: currentOwnerKey, text: '' });
    },
    refresh,
    save,
    update,
    remove
  };
}
