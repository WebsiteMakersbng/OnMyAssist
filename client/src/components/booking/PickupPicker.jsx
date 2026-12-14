import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api.js';
import { normalizePin } from './driverDraft.js';
import PickupCredit from './PickupCredit.jsx';
import './pickup.css';

const MAP_TOKEN = import.meta.env.VITE_LOCATIONIQ_TILE_TOKEN?.trim();
const NO_RESULTS = t('pickup.noPlaces');

function MapPanel(props) {
  useLocale();
  const [Map, setMap] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!MAP_TOKEN) return;
    let active = true;
    import('./PickupMap.jsx').then(
      ({ default: Component }) => { if (active) setMap(() => Component); },
      () => { if (active) setFailed(true); }
    );
    return () => { active = false; };
  }, []);
  if (!MAP_TOKEN || failed) {
    return <p className="alert" role="status">{t('pickup.mapUnavailable')}</p>;
  }
  if (!Map) return <p className="hint" role="status">{t('pickup.loadingMap')}</p>;
  return <Map token={MAP_TOKEN} {...props} />;
}

function useLookup(operation, payload) {
  const [response, setResponse] = useState(null);
  useLayoutEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await api(`/booking/pickup/${operation}`, {
          method: 'POST', signal: controller.signal, body: JSON.stringify(payload)
        });
        if (!controller.signal.aborted) setResponse({ payload, data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResponse({ payload, error: error.status === 429 ? error.message : t('pickup.lookupUnavailable') });
        }
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [operation, payload]);
  return payload && (response?.payload === payload ? response : { loading: true });
}

export default function PickupPicker({ serviceId, areaId, address, pin, onClose, onConfirm, id, title, destination = false, postalProofEnabled = false, pointRequired = !destination }) {
  useLocale();
  const inputId = useId();
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const locationRequest = useRef(0);
  const [candidateAddress, setCandidateAddress] = useState(address ?? '');
  const [coords, setCoords] = useState(() => ({ lat: pin?.lat ?? '', lng: pin?.lng ?? '' }));
  const [mapPoint, setMapPoint] = useState(pin);
  const [mapCenter, setMapCenter] = useState(pin);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResult, setActiveResult] = useState(-1);
  const [searchPayload, setSearchPayload] = useState(null);
  const [reverseRequest, setReverseRequest] = useState(null);
  const [dismissedReverse, setDismissedReverse] = useState(null);
  const [resultAreas, setResultAreas] = useState([]);
  const [validation, setValidation] = useState({});
  const [locationStatus, setLocationStatus] = useState('');

  const lookup = useLookup('search', searchPayload?.areaId === areaId ? searchPayload : null);
  const results = lookup?.data?.results ?? [];
  const reverse = useLookup('reverse', reverseRequest);
  const suggestion = dismissedReverse !== reverseRequest ? reverse?.data?.address : null;
  const waitingForPickup = !destination && reverse?.loading;
  const displayedAddress = suggestion || candidateAddress;
  const hasResults = searchOpen && results.length > 0;
  const selected = hasResults && activeResult >= 0 && activeResult < results.length ? activeResult : -1;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    searchRef.current.focus();
    return () => {
      locationRequest.current += 1;
      dialog.close();
    };
  }, []);
  // PIN mode: reopening the picker on a saved point fetches a fresh
  // receipt for it, so confirming again carries current evidence.
  const initialProofFetched = useRef(false);
  useEffect(() => {
    if (initialProofFetched.current || destination || !postalProofEnabled) return;
    initialProofFetched.current = true;
    const point = normalizePin(pin);
    if (point) setReverseRequest({ serviceId, ...point });
  }, [destination, pin, postalProofEnabled, serviceId]);

  useLayoutEffect(() => {
    if (searchOpen && query.trim().length >= 3) {
      setSearchPayload({ serviceId, areaId, query: query.trim() });
    } else {
      setSearchPayload(null);
    }
    setActiveResult(-1);
  }, [areaId, query, searchOpen, serviceId]);

  const adjustPoint = useCallback((position) => {
    const point = normalizePin(position);
    if (!point) return;
    locationRequest.current += 1;
    setLocationStatus('');
    setCoords(point);
    setMapPoint(point);
    if (destination) setCandidateAddress('');
    setResultAreas([]);
    setReverseRequest({ serviceId, ...point });
    setValidation((previous) => ({ ...previous, point: undefined }));
  }, [destination, serviceId]);

  function locate() {
    if (!window.isSecureContext || !navigator.geolocation) {
      setLocationStatus(t(window.isSecureContext ? 'field.noLocationNotice' : 'field.secureLocationNotice'));
      return;
    }
    const request = ++locationRequest.current;
    setLocationStatus(t('field.findingYou'));
    navigator.geolocation.getCurrentPosition(({ coords: { latitude, longitude } }) => {
      if (request !== locationRequest.current) return;
      const point = { lat: latitude, lng: longitude };
      adjustPoint(point);
      setMapCenter(point);
    }, (error) => {
      if (request === locationRequest.current) {
        setLocationStatus(t(error.code === 1 ? 'field.locationDenied' : 'field.locationUnreadable'));
      }
    }, { enableHighAccuracy: true, timeout: 10000 });
  }

  function changeCoordinate(key, value) {
    locationRequest.current += 1;
    setLocationStatus('');
    const next = { ...coords, [key]: value };
    setCoords(next);
    const point = normalizePin(next);
    setMapPoint(point);
    setMapCenter(point);
    if (destination && point) setCandidateAddress('');
    setResultAreas([]);
    setReverseRequest(point ? { serviceId, ...point } : null);
    setValidation((previous) => ({ ...previous, point: undefined }));
  }

  function chooseResult(result) {
    const point = { lat: result.lat, lng: result.lng };
    locationRequest.current += 1;
    setLocationStatus('');
    setCoords(point);
    setMapPoint(point);
    setMapCenter(point);
    const areaNames = result.areaNames ?? [];
    // PIN mode always reverse-looks-up a chosen search result so the
    // confirmation carries a signed receipt for the exact point.
    const areaLookup = !destination && (postalProofEnabled || !areaNames.length) ? { serviceId, ...point } : null;
    setResultAreas(areaNames);
    setReverseRequest(areaLookup);
    setDismissedReverse(areaLookup);
    setCandidateAddress(result.address);
    setValidation((previous) => ({ ...previous, address: undefined, point: undefined }));
    setQuery('');
    setSearchOpen(false);
    searchRef.current.focus();
  }

  function searchKey(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (selected >= 0) chooseResult(results[selected]);
    } else if (event.key === 'Escape' && searchOpen && query.trim().length >= 3) {
      event.preventDefault();
      event.stopPropagation();
      setSearchOpen(false);
    } else if (hasResults && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = event.key === 'ArrowDown'
        ? (selected + 1) % results.length
        : (selected < 0 ? results.length - 1 : (selected + results.length - 1) % results.length);
      setActiveResult(next);
      document.getElementById(`${inputId}-result-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (!searchOpen && event.key === 'ArrowDown') {
      setSearchOpen(true);
    }
  }

  function confirm() {
    const cleanAddress = displayedAddress.trim();
    const point = normalizePin(coords);
    const addressError = !cleanAddress || cleanAddress.length > 500
      ? t(destination ? 'pickup.destinationAddressError' : 'pickup.addressTooLong') : '';
    const needsPoint = pointRequired || coords.lat !== '' || coords.lng !== '';
    const pointError = needsPoint && !point ? t('pickup.coordinatesRange') : '';
    if (addressError || pointError) {
      setValidation({ address: addressError, point: pointError });
      return;
    }
    onConfirm(
      cleanAddress, point,
      destination ? undefined : reverse?.data?.areaNames ?? resultAreas,
      destination ? undefined : {
        postalCode: reverse?.data?.pickupPostalCode ?? null,
        postalProof: reverse?.data?.pickupPostalProof ?? null
      }
    );
    onClose();
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      id={id}
      className="dialog pickup-picker"
      aria-labelledby={`${inputId}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={`${inputId}-title`}>{title}</h2>
      <div className="pickup-picker__body">
        <div className="field pickup-search">
          <label htmlFor={`${inputId}-search`}>{t('pickup.searchPlaceholder')}</label>
          <input
            ref={searchRef}
            id={`${inputId}-search`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hasResults}
            aria-controls={hasResults ? `${inputId}-results` : undefined}
            aria-activedescendant={selected >= 0 ? `${inputId}-result-${selected}` : undefined}
            autoComplete="off"
            maxLength={120}
            value={query}
            onKeyDown={searchKey}
            onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
          />
          {hasResults && (
            <ul className="pickup-results" id={`${inputId}-results`} role="listbox"
              aria-label={t(destination ? 'pickup.destinationSearchResults' : 'pickup.searchResults')}>
              {results.map((place, index) => (
                <li
                  key={index}
                  id={`${inputId}-result-${index}`}
                  role="option"
                  aria-selected={selected === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseResult(place)}
                >
                  <strong>{place.label}</strong>
                  {place.address !== place.label && <span>{place.address}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="hint pickup-status" role="status">
            {lookup?.loading ? t('pickup.searching') : lookup?.error || (lookup?.data && (
              results.length ? `${results.length} ${t('pickup.resultsHelp')}` : NO_RESULTS
            ))}
          </p>
          <PickupCredit />
        </div>

        <div>
          <button type="button" className="btn btn--ghost" onClick={locate}>{t('field.useMyLocation')}</button>
          <p className="hint pickup-status" role="status">{locationStatus}</p>
        </div>
        <MapPanel point={mapPoint} center={mapCenter} onPoint={adjustPoint} destination={destination} />

        <div className="field">
          <label htmlFor={`${inputId}-address`}>{t(destination ? 'pickup.destinationAddress' : 'pickup.addressToConfirm')}</label>
          <textarea
            id={`${inputId}-address`}
            maxLength={500}
            value={displayedAddress}
            aria-invalid={Boolean(validation.address)}
            aria-describedby={validation.address ? `${inputId}-address-error` : undefined}
            onChange={(event) => {
              locationRequest.current += 1;
              setLocationStatus('');
              setCandidateAddress(event.target.value);
              setDismissedReverse(reverseRequest);
              setValidation((previous) => ({ ...previous, address: undefined }));
            }}
          />
          {validation.address && <p id={`${inputId}-address-error`} className="field__error" role="alert">{validation.address}</p>}
        </div>

        <p className="hint pickup-status" role="status">
          {suggestion ? `${t('pickup.suggestedAddress')} · ${suggestion}` : reverse?.loading ? t('pickup.findingAddress')
            : reverse?.error || (reverse?.data && !reverse.data.address && t('pickup.noNearbyAddress'))}
        </p>
        {!destination && reverse?.data?.pickupPostalCode && (
          <p className="hint pickup-status" role="status">
            {t('booking.pickupPostalCode')}: {reverse.data.pickupPostalCode}
          </p>
        )}
        {suggestion && (!destination || displayedAddress !== suggestion) && (
          <div className="pickup-actions">
            <button type="button" className="btn btn--ghost" onClick={() => {
              setCandidateAddress(suggestion);
              setDismissedReverse(reverseRequest);
              setValidation((previous) => ({ ...previous, address: undefined }));
              document.getElementById(`${inputId}-address`)?.focus();
            }}>{t('pickup.useSuggestedAddress')}</button>
            <PickupCredit />
          </div>
        )}

        <details open={validation.point ? true : undefined}>
          <summary>{t('booking.enterCoordinates')}</summary>
          <div className="pickup-coordinates">
            {Object.entries({ lat: 'field.latitude', lng: 'field.longitude' }).map(([key, label]) => (
              <div className="field" key={key}>
                <label htmlFor={`${inputId}-${key}`}>{t(label)}</label>
                <input id={`${inputId}-${key}`} inputMode="decimal" value={coords[key]}
                  aria-invalid={Boolean(validation.point)}
                  aria-describedby={validation.point ? `${inputId}-point-error` : undefined}
                  onChange={(event) => changeCoordinate(key, event.target.value)} />
              </div>
            ))}
          </div>
        </details>
        {validation.point && <p id={`${inputId}-point-error`} className="field__error" role="alert">{validation.point}</p>}
      </div>
      <div className="pickup-actions pickup-picker__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn" disabled={waitingForPickup} onClick={confirm}>{t(destination ? 'booking.confirmDestination' : 'booking.confirmPickup')}</button>
      </div>
    </dialog>,
    document.body
  );
}
