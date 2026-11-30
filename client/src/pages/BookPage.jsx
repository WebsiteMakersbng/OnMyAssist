import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, formatDuration, formatRate } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAreas } from '../useAreas.js';
import { useServices } from '../useServices.js';
import LoginDialog from '../components/LoginDialog.jsx';
import ServiceFields from '../components/ServiceFields.jsx';
import Review from '../components/booking/Review.jsx';
import ServicePicker from '../components/booking/ServicePicker.jsx';
import StepBar from '../components/booking/StepBar.jsx';
import { buildSteps, clearDraft, readDraft, saveDraft } from '../components/booking/steps.js';
import { ArrowRight, Check, Phone } from '../components/Icons.jsx';

function ServiceSummary({ service }) {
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
            <dt>Booking length</dt>
            <dd>{formatDuration(service.durationMinutes)}</dd>
          </div>
          <div>
            <dt>Rate</dt>
            <dd>
              {formatRate(service.rateAmount)} / {service.rateUnit}
            </dd>
          </div>
        </dl>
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
  const [answers, setAnswers] = useState(draft.answers || {});
  const [progress, setProgress] = useState({ slug: draft.slug, index: draft.reached || 0 });
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [sending, setSending] = useState(false);
  const [askLogin, setAskLogin] = useState(false);

  const named = services.find((entry) => entry.slug === params.get('service'));
  const service = named || services.find((entry) => entry.slug === draft.slug) || services[0];
  const steps = buildSteps(service, areas);
  const last = steps.length - 1;

  // Arriving with a service already chosen (from another page) starts at the second step.
  const opening = named ? 1 : 0;
  const reached = Math.min(last, Math.max(progress.slug === service.slug ? progress.index : 0, opening));
  const wanted = params.get('step') ? steps.findIndex((entry) => entry.id === params.get('step')) : opening;
  const current = Math.max(0, Math.min(wanted, reached));
  const step = steps[current];

  const formRef = useRef(null);
  const headingRef = useRef(null);
  const shownStep = useRef(step.id);
  const visit = useRef(location.key);
  visit.current = location.key;

  // An area or date picked on the home page fills the form, then leaves the address.
  useEffect(() => {
    const area = params.get('area');
    const date = params.get('date');
    if (!area && !date) return;
    if (area) setAreaId(area);
    const dateField = service.formFields.find((field) => field.type === 'date');
    if (date && dateField) setAnswers((entered) => ({ ...entered, [dateField.key]: date }));
    setParams(
      (next) => {
        next.delete('area');
        next.delete('date');
        return next;
      },
      { replace: true }
    );
  }, [params, service, setParams]);

  useEffect(() => {
    saveDraft({ slug: service.slug, areaId, answers, reached });
  }, [service.slug, areaId, answers, reached]);

  function focusProblem() {
    const field = formRef.current?.querySelector('[data-invalid="true"]');
    if (!field) return false;
    field.scrollIntoView({ block: 'center' });
    field.querySelector('input, select, textarea')?.focus({ preventScroll: true });
    return true;
  }

  // After moving to another page, put the reader at its start (or at the field to fix).
  useEffect(() => {
    if (shownStep.current === step.id) return;
    shownStep.current = step.id;
    setSending(false);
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
    answers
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
    setSending(false);
    setProgress({ slug: service.slug, index: Math.max(reached, next) });
    go(next);
  }

  // Shows the server's complaints, on whichever page holds the first of them.
  function showProblem(failure) {
    const details = failure.details || {};
    const found = steps.findIndex((entry) => entry.keys.some((key) => details[key]));
    const target = found < 0 ? current : found;
    setErrors(details);
    setProblem({ step: steps[target].id, message: failure.message });
    setSending(false);
    if (target !== current) go(target);
    else window.requestAnimationFrame(focusProblem);
  }

  async function send(activeToken) {
    setAskLogin(false);
    setSending(true);
    setProblem(null);
    try {
      const result = await api('/customer/requests', {
        method: 'POST',
        token: activeToken,
        body: JSON.stringify(booking())
      });
      clearDraft();
      navigate('/dashboard/customer', { state: { submitted: result.request } });
    } catch (failure) {
      // The session ended (it expired, or the server restarted): sign in again.
      if (failure.status === 401 || failure.status === 403) {
        signOut();
        setSending(false);
        setAskLogin(true);
        return;
      }
      showProblem(failure);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (sending) return;
    if (step.id === 'service') {
      advance();
      return;
    }

    const startedOn = visit.current;
    setSending(true);
    setProblem(null);
    let failure = null;
    try {
      // The server checks the whole booking; each page only acts on its own fields.
      await api('/booking/check', { method: 'POST', body: JSON.stringify(booking()) });
    } catch (checkFailure) {
      failure = checkFailure;
    }
    // The visitor moved elsewhere while we were waiting.
    if (visit.current !== startedOn) {
      setSending(false);
      return;
    }

    if (step.id !== 'review') {
      const own = step.keys.filter((key) => failure?.details?.[key]);
      if (failure && !failure.details) {
        showProblem(failure);
      } else if (own.length) {
        showProblem({
          message: 'Check the highlighted fields.',
          details: Object.fromEntries(own.map((key) => [key, failure.details[key]]))
        });
      } else {
        advance();
      }
      return;
    }

    if (failure) {
      showProblem(failure);
    } else if (token && user?.role === 'customer') {
      send(token);
    } else {
      setSending(false);
      setAskLogin(true);
    }
  }

  const areaName = areas.find((area) => String(area.id) === String(areaId))?.name;
  const choosing = step.id === 'service';

  return (
    <>
      <StepBar
        steps={steps}
        current={current}
        reached={reached}
        onSelect={(index) => {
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

          {choosing && (
            <ServicePicker services={services} selected={service.slug} onChoose={chooseService} />
          )}

          {step.asksArea && (
            <div className="field" data-invalid={errors.areaId ? 'true' : 'false'}>
              <label htmlFor="answer-area">Your area</label>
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

          {step.fields.length > 0 && (
            <ServiceFields
              key={`${service.slug}-${step.id}`}
              fields={step.fields}
              answers={answers}
              errors={errors}
              onChange={(key, value) => {
                setAnswers((entered) => ({ ...entered, [key]: value }));
                clearError(key);
              }}
            />
          )}

          {step.id === 'review' && (
            <Review
              service={service}
              steps={steps}
              areaName={areaName}
              answers={answers}
              onEdit={(index) => go(index)}
            />
          )}

          {problem?.step === step.id && (
            <p className="alert" role="alert">
              {problem.message}
            </p>
          )}

          <div className="book__nav">
            {current > 0 && (
              <button type="button" className="btn btn--ghost btn--large" onClick={goBack}>
                Back
              </button>
            )}
            <button type="submit" className="btn btn--large book__next" disabled={sending}>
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
          {step.id === 'review' && user?.role !== 'customer' && (
            <p className="book__note">You will be asked to sign in before it is sent.</p>
          )}
        </form>

        {!choosing && <ServiceSummary service={service} />}
      </div>

      {askLogin && (
        <LoginDialog serviceName={service.name} onSignedIn={send} onClose={() => setAskLogin(false)} />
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
