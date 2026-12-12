import { t, useLocale } from '../../i18n.js';
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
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

export default function PickupPicker({ mode, serviceId, areaId, address, pin, onClose, onConfirm, id, ref }) {
  useLocale();
  const inputId = useId();
  const searchRef = useRef(null);
  const latitudeRef = useRef(null);
  const locateRequest = useRef(0);
  const [candidateAddress, setCandidateAddress] = useState(address ?? '');
  const [coords, setCoords] = useState(() => ({ lat: pin?.lat ?? '', lng: pin?.lng ?? '' }));
  const [mapPoint, setMapPoint] = useState(pin);
  const [mapCenter, setMapCenter] = useState(pin);
  const [manual, setManual] = useState(mode === 'manual');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResult, setActiveResult] = useState(-1);
  const [searchPayload, setSearchPayload] = useState(null);
  const [reversePayload, setReversePayload] = useState(null);
  const [suggestedAddress, setSuggestedAddress] = useState(null);
  const [locationStatus, setLocationStatus] = useState('');
  const [accuracy, setAccuracy] = useState(null);
  const [validation, setValidation] = useState({});

  const lookup = useLookup('search', searchPayload?.areaId === areaId ? searchPayload : null);
  const results = lookup?.data?.results ?? [];
  const reverse = useLookup('reverse', reversePayload);
  const suggestion = suggestedAddress || reverse?.data?.address;
  const hasResults = searchOpen && results.length > 0;
  const selected = hasResults && activeResult >= 0 && activeResult < results.length ? activeResult : -1;

  useLayoutEffect(() => {
    return () => { locateRequest.current += 1; };
  }, []);
  useLayoutEffect(() => {
    (manual ? latitudeRef : searchRef).current?.focus();
  }, [manual]);
  useLayoutEffect(() => {
    if (searchOpen && query.trim().length >= 3) {
      setSearchPayload({ serviceId, areaId, query: query.trim() });
    } else {
      setSearchPayload(null);
    }
    setActiveResult(-1);
  }, [areaId, query, searchOpen, serviceId]);

  const cancelLocation = useCallback(() => {
    locateRequest.current += 1;
    setLocationStatus('');
    setAccuracy(null);
  }, []);

  const adjustPoint = useCallback((position, reportedAccuracy) => {
    const point = normalizePin(position);
    if (!point) return false;
    cancelLocation();
    setCoords(point);
    setMapPoint(point);
    setSuggestedAddress(null);
    setReversePayload({ serviceId, ...point });
    setValidation((previous) => ({ ...previous, point: undefined }));
    if (Number.isFinite(reportedAccuracy)) setAccuracy(Math.round(reportedAccuracy));
    return point;
  }, [cancelLocation, serviceId]);

  function locate() {
    cancelLocation();
    if (!navigator.geolocation) {
      setLocationStatus(t('pickup.browserLocationFailed'));
      return;
    }
    const request = locateRequest.current;
    setLocationStatus(t('pickup.findingLocation'));
    navigator.geolocation.getCurrentPosition(({ coords: fix }) => {
      if (request !== locateRequest.current) return;
      const point = adjustPoint({ lat: fix.latitude, lng: fix.longitude }, fix.accuracy);
      if (point) setMapCenter(point);
      else setLocationStatus(t('pickup.locationNotFound'));
    }, (error) => {
      if (request !== locateRequest.current) return;
      setLocationStatus(error.code === 1
        ? t('pickup.locationDeniedShort')
        : t('pickup.locationNotFound'));
    }, { timeout: 10000 });
  }

  useImperativeHandle(ref, () => ({ locate }));

  function chooseResult(result) {
    cancelLocation();
    const point = { lat: result.lat, lng: result.lng };
    setCoords(point);
    setMapPoint(point);
    setMapCenter(point);
    setReversePayload(null);
    if (candidateAddress.trim()) setSuggestedAddress(result.address);
    else {
      setCandidateAddress(result.address);
      setValidation((previous) => ({ ...previous, address: undefined }));
      setSuggestedAddress(null);
    }
    setValidation((previous) => ({ ...previous, point: undefined }));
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

  function coordinateChanged(key, value) {
    cancelLocation();
    setCoords((previous) => ({ ...previous, [key]: value }));
    setMapPoint(undefined);
    setReversePayload(null);
    setSuggestedAddress(null);
    setValidation((previous) => ({ ...previous, point: undefined }));
  }

  function confirm() {
    const cleanAddress = candidateAddress.trim();
    const point = normalizePin(coords);
    const addressError = !cleanAddress || cleanAddress.length > 500 ? t('pickup.addressTooLong') : '';
    const pointError = !point ? t('pickup.coordinatesRange') : '';
    if (addressError || pointError) {
      setValidation({ address: addressError, point: pointError });
      return;
    }
    onConfirm(cleanAddress, point);
    onClose();
  }

  return (
    <section
      id={id}
      className="pickup-picker"
      aria-labelledby={`${inputId}-title`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <h3 id={`${inputId}-title`}>{mode === 'map' ? t('booking.choosePickupMap') : t('pickup.enterPickupCoordinates')}</h3>
      {mode === 'map' && (
        <>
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
              <ul className="pickup-results" id={`${inputId}-results`} role="listbox" aria-label={t('pickup.searchResults')}>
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

          <MapPanel point={mapPoint} center={mapCenter} onPoint={adjustPoint} />
          {!manual && <div className="pickup-actions">
            <button type="button" className="btn btn--ghost" onClick={() => setManual(true)}>{t('booking.enterCoordinates')}</button>
          </div>}
          <p className="hint pickup-status" role="status">
            {locationStatus || (accuracy != null ? `${t('pickup.accuracyPrefix')} ${accuracy} m.` : '')}
          </p>
        </>
      )}

      <div className="field">
        <label htmlFor={`${inputId}-address`}>{t('pickup.addressToConfirm')}</label>
        <textarea
          id={`${inputId}-address`}
          maxLength={500}
          value={candidateAddress}
          aria-invalid={Boolean(validation.address)}
          aria-describedby={validation.address ? `${inputId}-address-error` : undefined}
          onChange={(event) => {
            setCandidateAddress(event.target.value);
            setReversePayload(null);
            setSuggestedAddress(null);
            setValidation((previous) => ({ ...previous, address: undefined }));
          }}
        />
        {validation.address && <p id={`${inputId}-address-error`} className="field__error" role="alert">{validation.address}</p>}
      </div>

      {mode === 'map' && (
        <>
          <p className="hint pickup-status" role="status">
            {suggestion ? `${t('pickup.suggestedAddress')} · ${suggestion}` : reverse?.loading ? t('pickup.findingAddress')
              : reverse?.error || (reverse?.data && t('pickup.noNearbyAddress'))}
          </p>
          {suggestion && (
            <div className="pickup-actions">
              <button type="button" className="btn btn--ghost" onClick={() => {
                setCandidateAddress(suggestion);
                setSuggestedAddress(null);
                setReversePayload(null);
                setValidation((previous) => ({ ...previous, address: undefined }));
                document.getElementById(`${inputId}-address`)?.focus();
              }}>{t('pickup.useSuggestedAddress')}</button>
              <PickupCredit />
            </div>
          )}
        </>
      )}

      {manual ? (
        <div className="fields">
          {[['lat', t('field.latitude')], ['lng', t('field.longitude')]].map(([key, label]) => (
            <div className="field field--half" key={key}>
              <label htmlFor={`${inputId}-${key}`}>{label}</label>
              <input
                ref={key === 'lat' ? latitudeRef : undefined}
                id={`${inputId}-${key}`}
                inputMode="decimal"
                value={coords[key]}
                aria-invalid={Boolean(validation.point)}
                aria-describedby={validation.point ? `${inputId}-point-error` : undefined}
                onChange={(event) => coordinateChanged(key, event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="hint" role="status">
          {mapPoint ? `${t('pickup.candidatePinShort')} · ${mapPoint.lat.toFixed(6)}, ${mapPoint.lng.toFixed(6)}` : t('pickup.choosePointToConfirm')}
        </p>
      )}

      {validation.point && <p id={`${inputId}-point-error`} className="field__error" role="alert">{validation.point}</p>}
      <div className="pickup-actions">
        <button type="button" className="btn" onClick={confirm}>{t('booking.confirmPickup')}</button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </section>
  );
}
