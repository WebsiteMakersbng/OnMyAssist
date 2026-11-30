import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Alert } from '../components/Icons.jsx';

const emptyForm = { name: '', email: '', phone: '', serviceSlug: '', message: '' };

export default function ContactPage() {
  const [searchParams] = useSearchParams();
  const [form, setForm] = useState({ ...emptyForm, serviceSlug: searchParams.get('service') || '' });
  const [services, setServices] = useState([]);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('idle');
  const [submitError, setSubmitError] = useState('');
  const [reference, setReference] = useState('');

  useEffect(() => {
    let active = true;
    api('/services')
      .then((data) => {
        if (active) setServices(data.services || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };

  async function handleSubmit(event) {
    event.preventDefault();
    setStatus('submitting');
    setSubmitError('');
    setErrors({});

    try {
      const result = await api('/enquiries', {
        method: 'POST',
        body: JSON.stringify(form)
      });
      setReference(result.reference);
      setStatus('success');
      setForm({ ...emptyForm });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      if (error.details) setErrors(error.details);
      setSubmitError(error.message);
      setStatus('idle');
    }
  }

  const fieldState = (field) => (errors[field] ? 'true' : 'false');

  return (
    <div className="page">
      <div className="shell">
        <header className="page-head">
          <h1>Tell us the job, the date, and the area.</h1>
          <p>
            A coordinator reads every enquiry. We reply the same working day with the name of
            the professional, the rate, and any question we still need answered.
          </p>
        </header>

        <div className="contact">
          <div>
            {status === 'success' ? (
              <div className="success" role="status">
                <h2>Your enquiry is with a coordinator.</h2>
                <p>
                  We reply to {form.email || 'your email'} within the working day. If the job is
                  urgent, call the number on this page and quote the reference below.
                </p>
                <span className="success__ref">Reference {reference}</span>
                <p style={{ marginTop: 'var(--s-6)' }}>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => {
                      setStatus('idle');
                      setReference('');
                    }}
                  >
                    Send another enquiry
                  </button>
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate>
                {submitError && (
                  <div className="alert" role="alert">
                    <Alert />
                    <div>
                      <strong>We could not send that.</strong>
                      <div>{submitError}</div>
                    </div>
                  </div>
                )}

                <div className="form__row">
                  <div className="field" data-invalid={fieldState('name')}>
                    <label htmlFor="name">Your name</label>
                    <input
                      id="name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      value={form.name}
                      onChange={update('name')}
                      aria-invalid={fieldState('name')}
                      aria-describedby={errors.name ? 'name-error' : undefined}
                      required
                    />
                    {errors.name && <p className="field__error" id="name-error">{errors.name}</p>}
                  </div>

                  <div className="field" data-invalid={fieldState('email')}>
                    <label htmlFor="email">Email</label>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={form.email}
                      onChange={update('email')}
                      aria-invalid={fieldState('email')}
                      aria-describedby={errors.email ? 'email-error' : undefined}
                      required
                    />
                    {errors.email && <p className="field__error" id="email-error">{errors.email}</p>}
                  </div>
                </div>

                <div className="form__row">
                  <div className="field" data-invalid={fieldState('phone')}>
                    <label htmlFor="phone">
                      Phone <span className="hint">(optional)</span>
                    </label>
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      value={form.phone}
                      onChange={update('phone')}
                      aria-invalid={fieldState('phone')}
                      aria-describedby={errors.phone ? 'phone-error' : undefined}
                    />
                    {errors.phone && <p className="field__error" id="phone-error">{errors.phone}</p>}
                  </div>

                  <div className="field">
                    <label htmlFor="serviceSlug">Service</label>
                    <select
                      id="serviceSlug"
                      name="serviceSlug"
                      value={form.serviceSlug}
                      onChange={update('serviceSlug')}
                    >
                      <option value="">Not sure yet</option>
                      {services.map((service) => (
                        <option key={service.slug} value={service.slug}>
                          {service.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="field" data-invalid={fieldState('message')}>
                  <label htmlFor="message">The job</label>
                  <textarea
                    id="message"
                    name="message"
                    value={form.message}
                    onChange={update('message')}
                    aria-invalid={fieldState('message')}
                    aria-describedby={errors.message ? 'message-error' : 'message-hint'}
                    required
                  />
                  <p className="hint" id="message-hint" style={{ marginTop: '6px', fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
                    Area, dates, and roughly how many hours. Leave out anything sensitive.
                  </p>
                  {errors.message && <p className="field__error" id="message-error">{errors.message}</p>}
                </div>

                <div className="form__submit">
                  <button type="submit" className="btn" disabled={status === 'submitting'}>
                    {status === 'submitting' ? 'Sending…' : 'Send enquiry'}
                  </button>
                  <p className="form__note">
                    We use these details to answer this enquiry.
                  </p>
                </div>
              </form>
            )}
          </div>

          <aside className="contact__aside">
            <h2>Or call the office.</h2>
            <ul className="contact__list">
              <li>
                <p className="contact__label">Phone</p>
                <p className="contact__value">
                  <a href="tel:+914012345678">+91 40 1234 5678</a>
                </p>
              </li>
              <li>
                <p className="contact__label">Email</p>
                <p className="contact__value">
                  <a href="mailto:hello@onmyassist.in">hello@onmyassist.in</a>
                </p>
              </li>
              <li>
                <p className="contact__label">Office</p>
                <p className="contact__value">
                  Road No. 12, Banjara Hills
                  <br />
                  Hyderabad 500034
                </p>
              </li>
            </ul>

            <div className="contact__hours">
              <strong>Coordinator hours</strong>
              Monday to Saturday, 8am to 9pm. Sunday, 9am to 6pm. A booking made after hours is
              confirmed the next morning.
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
