import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, bookingQuote, formatDuration, formatQuantity, formatRate } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import { structuredTripFields } from '../../../shared/driver-trip.mjs';
import { formatDistanceRate } from '../driverBooking.js';
import DriverTripFields from '../components/booking/DriverTripFields.jsx';
import { changedTerms, reviewTerms, selectedCategory, syncDriverDraft, tripPayload } from '../components/booking/driverDraft.js';
import LoginDialog from '../components/LoginDialog.jsx';
import ServiceFields from '../components/ServiceFields.jsx';
import Review from '../components/booking/Review.jsx';
import ServicePicker from '../components/booking/ServicePicker.jsx';
import StepBar from '../components/booking/StepBar.jsx';
import { buildSteps, clearDraft, readDraft, saveDraft } from '../components/booking/steps.js';
import { ArrowRight, Check, Phone } from '../components/Icons.jsx';

const EMPTY_ANSWERS = {};

function ServiceSummary({ service, quote, distanceRate }) {
  return (
    <aside className="book__aside">
      <figure className="book__photo">
        <img src={service.imageUrl} alt="" width="1200" height="800" />
        <figcaption>
          <span>{service.category}</span>
          <strong>{service.name}</strong>
        </figcaption>
      </figure>
      <div className="book__info">
        <p>{service.description}</p>
        <dl className="book__facts">
          <div>
            <dt>{service.bookingQuantity ? 'Minimum booking' : 'Booking length'}</dt>
            <dd>{service.bookingQuantity
              ? formatQuantity(service.bookingQuantity.min, service.rateUnit)
              : formatDuration(service.durationMinutes)}
            </dd>
          </div>
          <div>
            <dt>Rate</dt>
            <dd>
              {formatRate(service.rateAmount)} / {service.rateUnit}
            </dd>
          </div>
          {quote && (
            <div>
              <dt>{service.driverBookingMode === 'structured' ? 'Hourly subtotal' : 'Booking total'}</dt>
              <dd>{formatRate(quote.priceAmount)}</dd>
            </div>
          )}
          {distanceRate != null && (
            <div><dt>Distance rate</dt><dd>{formatDistanceRate(distanceRate)}</dd></div>
          )}
        </dl>
        {distanceRate != null && <p className="hint">Dispatch will confirm the total by phone or message.</p>}
        {service.includes.length > 0 && (
          <ul className="includes">
            {service.includes.map((item) => (
              <li key={item}>
                <Check />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="book__help">
          <Phone /> Need help? Call <a href="tel:+914012345678">+91 40 1234 5678</a>
        </p>
      </div>
    </aside>
  );
}

// The booking flow. The page being shown is in the address (?step=), so the browser's
// back and forward buttons move through it.
function BookingFlow({ services, areas }) {
  const { token, user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  const [draft] = useState(readDraft);
  const [areaId, setAreaId] = useState(draft.areaId || '');
  const [entries, setEntries] = useState(() => ({
    [draft.slug]: { answers: draft.answers, quantity: draft.quantity, driver: draft.driver }
  }));
  const [progress, setProgress] = useState({ slug: draft.slug, index: draft.reached || 0 });
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [sending, setSending] = useState(false);
  const [askLogin, setAskLogin] = useState(false);
  const [serviceUpdates, setServiceUpdates] = useState({});

  const named = services.find((entry) => entry.slug === params.get('service'));
  const baseService = named || services.find((entry) => entry.slug === draft.slug) || services[0];
  const service = serviceUpdates[baseService.slug] ?? baseService;
  const {
    answers = EMPTY_ANSWERS, quantity = service.bookingQuantity?.min ?? 1, driver: savedDriver
  } = entries[service.slug] || {};
  const settings = service.driverBookingSettings;
  const homeDate = params.get('date');
  const driver = useMemo(() => {
    if (service.driverBookingMode !== 'structured') return null;
    return settings === savedDriver?.settings && !homeDate
      ? savedDriver
      : syncDriverDraft(savedDriver, answers, settings, homeDate);
  }, [service.driverBookingMode, savedDriver, answers, settings, homeDate]);
  const unavailable = service.driverBookingMode === 'unavailable';
  const quote = bookingQuote(service, quantity);
  const category = selectedCategory(driver);
  const terms = driver && reviewTerms(quote, category);
  const previousReview = driver?.previousReview ?? (changedTerms(driver?.reviewed, terms) ? driver.reviewed : null);
  const steps = buildSteps(service, areas);
  const last = steps.length - 1;

  // Arriving with a service already chosen (from another page) starts at the second step.
  const opening = named ? 1 : 0;
  const reached = Math.min(last, Math.max(progress.slug === service.slug ? progress.index : 0, opening));
  const wanted = params.get('step') ? steps.findIndex((entry) => entry.id === params.get('step')) : opening;
  const current = Math.max(0, Math.min(wanted, reached));
  const step = steps[current];

  const inFlight = useRef(false);
  const formRef = useRef(null);
  const headingRef = useRef(null);
  const shownStep = useRef(step.id);
  const visit = useRef(location.key);
  visit.current = location.key;

  function updateEntry(update) {
    setEntries((entered) => ({ ...entered, [service.slug]: update(entered[service.slug] || {}) }));
  }

  function setAnswer(key, value) {
    updateEntry((entry) => ({ ...entry, answers: { ...entry.answers, [key]: value } }));
  }

  // An area or date picked on the home page fills the form, then leaves the address.
  useEffect(() => {
    const area = params.get('area');
    const date = params.get('date');
    if (!area && !date) return;
    if (area) setAreaId(area);
    const dateField = service.formFields.find((field) => field.type === 'date');
    if (date && settings) {
      updateEntry((entry) => ({
        ...entry, driver: syncDriverDraft(entry.driver, entry.answers ?? EMPTY_ANSWERS, settings, date)
      }));
    }
    else if (date && dateField && !unavailable) setAnswer(dateField.key, date);
    else if (date && unavailable) return;
    setParams(
      (next) => {
        next.delete('area');
        next.delete('date');
        return next;
      },
      { replace: true }
    );
  }, [params, service, setParams, settings, unavailable]);

  useEffect(() => {
    if (unavailable && draft.slug !== service.slug) return;
    saveDraft({ slug: service.slug, areaId, answers, quantity, reached, driver: driver ?? savedDriver });
  }, [service.slug, areaId, answers, quantity, reached, driver, savedDriver, unavailable, draft.slug]);

  function focusProblem() {
    const field = formRef.current?.querySelector('[data-invalid="true"]');
    if (!field) return false;
    field.scrollIntoView({ block: 'center' });
    field.querySelector('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true });
    return true;
  }

  // After moving to another page, put the reader at its start (or at the field to fix).
  useEffect(() => {
    if (shownStep.current === step.id) return;
    shownStep.current = step.id;
    setAskLogin(false);
    if (focusProblem()) return;
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [step.id]);

  function go(index, { replace = false, slug = service.slug } = {}) {
    setParams(
      (next) => {
        next.set('service', slug);
        next.set('step', steps[index].id);
        return next;
      },
      { replace, state: replace ? location.state : { from: step.id } }
    );
  }

  function goBack() {
    // If the previous history entry is the previous step, really go back to it.
    if (location.state?.from === steps[current - 1].id) navigate(-1);
    else go(current - 1, { replace: true });
  }

  function chooseService(slug) {
    setErrors({});
    setProblem(null);
    // A different service asks different questions, so later steps must be revisited.
    if (slug !== service.slug) setProgress({ slug, index: 0 });
    setParams(
      (next) => {
        next.set('service', slug);
        next.set('step', 'service');
        return next;
      },
      { replace: true }
    );
  }

  const booking = () => ({
    serviceId: service.id,
    areaId: areaId ? Number(areaId) : undefined,
    quantity,
    answers: driver
      ? Object.fromEntries(Object.entries(answers).filter(([key]) => !structuredTripFields.has(key)))
      : answers
  });

  const clearError = (key) => {
    setProblem(null);
    setErrors((shown) => {
      if (!shown[key]) return shown;
      const next = { ...shown };
      delete next[key];
      return next;
    });
  };

  function advance() {
    const next = current + 1;
    setErrors({});
    setProblem(null);
    setProgress({ slug: service.slug, index: Math.max(reached, next) });
    go(next);
  }

  const ownsError = (page, key) => page.keys.includes(key) || (page.asksTrip && key.startsWith('driverBooking.'));

  // Shows the server's complaints, on whichever page holds the first of them.
  function showProblem(failure, navigation) {
    const details = failure.details || {};
    const found = steps.findIndex((entry) => Object.keys(details).some((key) => ownsError(entry, key)));
    const target = found < 0 ? current : found;
    setErrors(details);
    setProblem({ step: steps[target].id, message: failure.message, code: failure.code });
    if (target !== current) go(target, navigation);
    else window.requestAnimationFrame(focusProblem);
  }

  function changeDriver(update) {
    updateEntry((entry) => ({ ...entry, driver: update(entry.driver?.settings === settings ? entry.driver : driver) }));
  }

  function requireLocation(nextDriver, navigation) {
    const details = Object.fromEntries(nextDriver.pending.map((key) => [
      `driverBooking.${key}`,
      key === 'pickupPin' ? 'Review your pickup details.' : nextDriver.choices[key]
        ? 'This option changed. Confirm it or choose another.'
        : 'Your previous option is unavailable. Choose again.'
    ]));
    showProblem({ message: 'Check the updated booking options.', details }, navigation);
  }

  function saveReview(nextDriver, checked, previous = null) {
    updateEntry((entry) => ({ ...entry, driver: { ...nextDriver, reviewed: checked, previousReview: previous } }));
  }

  async function runBooking(activeToken) {
    if (inFlight.current) return;
    if (step.id === 'service') {
      advance();
      return;
    }
    if (unavailable) return;
    if (driver?.pending.length) {
      requireLocation(driver);
      return;
    }

    const startedOn = visit.current;
    const stillHere = () => visit.current === startedOn;
    const reviewing = step.id === 'review';
    const enteringReview = current + 1 === last;
    const request = booking();
    const tokenForSend = activeToken || (user?.role === 'customer' ? token : null);
    let nextDriver = driver;
    let nextQuote = quote;
    async function refreshService() {
      const { services: latestServices } = await api('/services');
      if (!stillHere()) return null;
      const latest = latestServices.find(({ id }) => id === service.id);
      if (!latest) throw new Error('That service is no longer offered.');
      setServiceUpdates((current) => ({ ...current, [service.slug]: latest }));
      return latest;
    }

    inFlight.current = true;
    setSending(true);
    setAskLogin(false);
    setProblem(null);

    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const currentRequest = nextDriver ? { ...request, driverBooking: tripPayload(nextDriver) } : request;
        try {
          const checked = await api('/booking/check', {
            method: 'POST',
            body: JSON.stringify(!nextDriver && reviewing ? { ...currentRequest, quote } : currentRequest)
          });
          if (!stillHere()) return;
          const checkedTerms = nextDriver && reviewTerms(checked.quote, selectedCategory(nextDriver), checked.ratePerKmPaise);
          if (reviewing && changedTerms(terms, checkedTerms)) {
            // The hourly setup can change without a booking settings revision.
            if (!await refreshService()) return;
            saveReview(nextDriver, checkedTerms, previousReview ?? terms);
            setProblem({ step: 'review', message: 'Review the current booking terms and send again.' });
            return;
          }

          if (!reviewing) {
            if (enteringReview && nextDriver) {
              if (changedTerms(reviewTerms(nextQuote, selectedCategory(nextDriver)), checkedTerms) && !await refreshService()) return;
              saveReview(nextDriver, checkedTerms, previousReview ??
                (changedTerms(driver?.reviewed, checkedTerms) ? driver.reviewed : null));
            }
            advance();
            return;
          }

          if (nextDriver) saveReview(nextDriver, checkedTerms);
          if (!tokenForSend) {
            setAskLogin(true);
            return;
          }

          const result = await api('/customer/requests', {
            method: 'POST',
            token: tokenForSend,
            body: JSON.stringify({
              ...currentRequest,
              quote: checked.quote,
              ...(nextDriver && { ratePerKmPaise: checked.ratePerKmPaise })
            })
          });
          clearDraft();
          navigate('/dashboard/customer', { state: { submitted: result.request } });
          return;
        } catch (failure) {
          if (!stillHere()) return;
          if (failure.code === 'driver_booking_review_required' && nextDriver) {
            const latest = await refreshService();
            if (latest?.driverBookingMode !== 'structured') return;
            updateEntry((entry) => ({ ...entry, quantity }));
            nextDriver = syncDriverDraft(nextDriver, answers, latest.driverBookingSettings);
            nextQuote = bookingQuote(latest, quantity);
            const updatedTerms = reviewTerms(nextQuote, selectedCategory(nextDriver));
            const before = reviewing ? terms : driver?.reviewed;
            const changed = changedTerms(before, updatedTerms);
            saveReview(nextDriver, updatedTerms, changed ? previousReview ?? before : previousReview);
            if (nextDriver.pending.length) {
              requireLocation(nextDriver);
              return;
            }
            if (!nextQuote) {
              showProblem({
                message: 'The minimum or maximum booking length changed.',
                details: { bookingQuantity: 'Choose a booking length within the updated limits.' }
              });
              return;
            }
            if (reviewing && changed) {
              setProblem({ step: 'review', message: 'Review the current booking terms and send again.' });
              return;
            }
            continue;
          }
          if (nextDriver && failure.details?.bookingQuantity && (reviewing || enteringReview || step.asksQuantity)) {
            if (!await refreshService()) return;
            updateEntry((entry) => ({ ...entry, quantity }));
            showProblem(failure);
          } else if (failure.status === 401 || failure.status === 403) {
            signOut();
            setAskLogin(true);
          } else if (!reviewing && failure.details && !(enteringReview && nextDriver)) {
            const own = Object.entries(failure.details).filter(([key]) => ownsError(step, key));
            if (own.length) {
              showProblem({ message: 'Check the highlighted fields.', details: Object.fromEntries(own) });
            } else advance();
          } else showProblem(failure);
          return;
        }
      }
      showProblem({ message: 'Booking settings changed again. Try once more to check the current terms.' });
    } catch (failure) {
      if (stillHere()) showProblem(failure);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runBooking();
  }

  useEffect(() => {
    if (!driver || step.id === 'service' || step.asksTrip) return;
    if (driver.pending.length) requireLocation(driver, { replace: true });
    else if (step.id === 'review' && !quote) {
      showProblem({ message: 'Check your booking length.', details: { bookingQuantity: 'Choose a booking length within the current limits.' } });
    }
  }, [step.id, step.asksTrip, driver?.pending, Boolean(quote)]);

  const areaName = areas.find((area) => String(area.id) === String(areaId))?.name;
  const choosing = step.id === 'service';
  const showUnavailable = unavailable && !choosing;

  return (
    <>
      <StepBar
        steps={steps}
        current={current}
        reached={reached}
        onSelect={(index) => {
          if (inFlight.current) return;
          setProblem(null);
          if (index !== current) go(index);
        }}
      />

      <div className={`book__grid${choosing ? ' book__grid--wide' : ''}`}>
        <form className="book__panel" onSubmit={handleSubmit} ref={formRef} noValidate>
          <p className="book__count">
            Step {current + 1} of {steps.length}
            {!choosing && ` · ${service.name}`}
          </p>
          <h2 className="book__heading" ref={headingRef} tabIndex={-1}>
            {step.heading}
          </h2>

          {showUnavailable && (
            <p className="alert" role="alert">Driver Assist booking is temporarily unavailable</p>
          )}
          {!showUnavailable && (
            <fieldset className="book__controls" disabled={sending}>
              {choosing && (
                <ServicePicker services={services} selected={service.slug} onChoose={chooseService} />
              )}

              {step.asksArea && (
                <div className="field" data-invalid={errors.areaId ? 'true' : 'false'}>
                  <label htmlFor="answer-area">{driver ? 'Pickup area' : 'Your area'}</label>
                  <select
                    id="answer-area"
                    required
                    aria-invalid={errors.areaId ? 'true' : 'false'}
                    aria-describedby={errors.areaId ? 'answer-area-error' : undefined}
                    value={areaId}
                    onChange={(event) => {
                      setAreaId(event.target.value);
                      clearError('areaId');
                    }}
                  >
                    <option value="">Choose your area…</option>
                    {areas.map((area) => (
                      <option key={area.id} value={area.id}>
                        {area.name}
                      </option>
                    ))}
                  </select>
                  {errors.areaId && (
                    <p className="field__error" id="answer-area-error">
                      {errors.areaId}
                    </p>
                  )}
                </div>
              )}

              {step.asksTrip && driver && (
                <DriverTripFields
                  driver={driver}
                  serviceId={service.id}
                  areaId={areaId ? Number(areaId) : undefined}
                  errors={errors}
                  onChoice={(group, value) => {
                    changeDriver((data) => ({
                      ...data, choices: { ...data.choices, [group]: value },
                      ...(group === 'tripArea' && { reviewed: undefined, previousReview }),
                      pending: data.pending.filter((key) => key !== group)
                    }));
                    clearError(`driverBooking.${group}`);
                  }}
                  onTrip={(key, value, path) => {
                    changeDriver((data) => ({
                      ...data, trip: { ...data.trip, [key]: value },
                      ...(key === 'pickupAddress' && { pin: undefined })
                    }));
                    clearError(`driverBooking.trip.${path}`);
                  }}
                  onPickup={(pickupAddress, pin) => {
                    changeDriver((data) => ({
                      ...data, pin, trip: { ...data.trip, pickupAddress },
                      pending: pin ? data.pending.filter((key) => key !== 'pickupPin') : data.pending
                    }));
                    if (pin) clearError('driverBooking.trip.pickupAddress');
                    clearError('driverBooking.pickupPin');
                  }}
                  onConfirm={(key) => {
                    changeDriver((data) => ({ ...data, pending: data.pending.filter((item) => item !== key) }));
                    clearError(`driverBooking.${key}`);
                  }}
                />
              )}

              {step.fields.length > 0 && (
                <ServiceFields
                  key={`${service.slug}-${step.id}`}
                  fields={step.fields}
                  answers={answers}
                  errors={errors}
                  onChange={(key, value) => {
                    setAnswer(key, value);
                    clearError(key);
                  }}
                />
              )}

              {step.asksQuantity && (
                <div className="field" data-invalid={errors.bookingQuantity ? 'true' : 'false'}>
                  <label htmlFor="booking-quantity">Number of {service.rateUnit}s</label>
                  <input
                    id="booking-quantity"
                    type="number"
                    inputMode="numeric"
                    min={service.bookingQuantity.min}
                    max={service.bookingQuantity.max}
                    step="1"
                    required
                    aria-invalid={Boolean(errors.bookingQuantity)}
                    aria-describedby="booking-quantity-hint"
                    value={quantity}
                    onChange={(event) => {
                      const quantity = event.target.value;
                      updateEntry((entry) => ({
                        ...entry, quantity,
                        ...(driver && { driver: { ...driver, reviewed: undefined, previousReview } })
                      }));
                      clearError('bookingQuantity');
                    }}
                  />
                  <p id="booking-quantity-hint" className={errors.bookingQuantity ? 'field__error' : 'hint'}>
                    {errors.bookingQuantity || `Minimum ${formatQuantity(service.bookingQuantity.min, service.rateUnit)}.`}
                  </p>
                </div>
              )}

              {step.id === 'review' && (
                <Review
                  service={service}
                  steps={steps}
                  areaName={areaName}
                  answers={answers}
                  quote={quote}
                  driver={driver}
                  distanceRate={terms?.ratePerKmPaise}
                  previousReview={previousReview}
                  bookerName={user?.role === 'customer' ? user.displayName : undefined}
                  onEdit={(index) => go(index)}
                />
              )}

            </fieldset>
          )}

          {problem?.step === step.id && (
            <p className="alert" role="alert">
              {problem.message}
              {problem.code === 'booking_client_outdated' && (
                <> <button type="button" className="text-link" onClick={() => window.location.reload()}>Reload booking</button></>
              )}
            </p>
          )}

          <div className="book__nav">
            {current > 0 && (
              <button type="button" className="btn btn--ghost btn--large" disabled={sending} onClick={goBack}>
                Back
              </button>
            )}
            <button type="submit" className="btn btn--large book__next" disabled={sending || showUnavailable}>
              {step.id === 'review'
                ? sending
                  ? 'Sending…'
                  : 'Send request'
                : sending
                  ? 'Checking…'
                  : `Next: ${steps[current + 1].title}`}
              <ArrowRight />
            </button>
          </div>
          {!choosing && !showUnavailable && (
            <button type="button" className="text-link book__note" disabled={sending} onClick={() => {
              clearDraft();
              navigate('/services');
            }}>Discard draft</button>
          )}
          {step.id === 'review' && !showUnavailable && user?.role !== 'customer' && (
            <p className="book__note">You will be asked to sign in before it is sent.</p>
          )}
        </form>

        {!choosing && !showUnavailable && <ServiceSummary service={service} quote={quote} distanceRate={terms?.ratePerKmPaise} />}
      </div>

      {askLogin && (
        <LoginDialog serviceName={service.name} onSignedIn={runBooking} onClose={() => setAskLogin(false)} />
      )}
    </>
  );
}

export default function BookPage() {
  const { services, state } = useServices();
  const { areas, state: areaState } = useAreas();
  const loading = state === 'loading' || areaState === 'loading';
  const failed = state === 'error' || areaState === 'error';

  return (
    <div className="book">
      <div className="shell">
        <header className="book__head">
          <p className="eyebrow">Book a service</p>
          <h1>Tell us what you need.</h1>
        </header>

        {loading && !failed && <p className="loading-note">Loading the booking form…</p>}

        {failed && (
          <p className="alert" role="alert">
            The booking form did not load. Refresh the page, or call +91 40 1234 5678.
          </p>
        )}

        {!loading && !failed && services.length === 0 && (
          <p className="loading-note">
            No services are open for booking right now.{' '}
            <Link to="/contact" className="text-link">Send us an enquiry</Link>.
          </p>
        )}

        {!loading && !failed && services.length > 0 && <BookingFlow services={services} areas={areas} />}
      </div>
    </div>
  );
}
