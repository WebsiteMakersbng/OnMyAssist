import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { Alert, ArrowRight, Calendar, Clock, Inbox, Phone, Pin } from '../components/Icons.jsx';
import './public-pages.css';
import { t, useLocale } from '../i18n.js';

const emptyForm = { name: '', email: '', phone: '', serviceSlug: '', message: '', website: '' };

export default function ContactPage() {
  useLocale();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const bookingReference = searchParams.get('booking') || '';
  const [form, setForm] = useState({
    ...emptyForm,
    serviceSlug: searchParams.get('service') || '',
    // In-context help (AUD-026): per-booking Get help links arrive with
    // the booking reference; start the message from that skeleton.
    ...(bookingReference ? { message: `${t('contact.regardingBooking')} ${bookingReference}: ` } : {})
  });
  const [services, setServices] = useState([]);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('idle');
  const [submitError, setSubmitError] = useState('');
  const [receipt, setReceipt] = useState(null);

  // Signed-in account details prefill the enquiry (AUD-026); fields the
  // visitor already typed are never overwritten.
  useEffect(() => {
    if (!user) return;
    setForm((current) => ({
      ...current,
      name: current.name || user.displayName || '',
      email: current.email || user.email || '',
      phone: current.phone || user.phone || ''
    }));
  }, [user]);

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

  function handleBurstClick(event) {
    const button = event.currentTarget;
    button.classList.remove('is-burst');
    void button.offsetWidth;
    button.classList.add('is-burst');
    window.setTimeout(() => button.classList.remove('is-burst'), 500);
  }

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
      setReceipt({ reference: result.reference, email: form.email });
      setStatus('success');
      setForm({ ...emptyForm });
      document.getElementById('enquiry')?.scrollIntoView();
    } catch (error) {
      if (error.details) setErrors(error.details);
      setSubmitError(error.message);
      setStatus('idle');
    }
  }

  const fieldState = (field) => (errors[field] ? 'true' : 'false');

  return (
    <div className="public-page">
      <section className="contact-page-hero" aria-labelledby="contact-title">
        <img className="contact-page-hero__image" src="/images/hero-driver.jpg" alt="" width="1600" height="1067" fetchPriority="high" />
        <div className="shell contact-page-hero__copy">
          <h1 id="contact-title">{t('contact.title')}</h1>
          <p>{t('contact.intro')}</p>
          <p className="contact-page-hero__hours"><Clock size={16} /> {t('contact.hours')}</p>
        </div>
      </section>
      <section className="catalog-process">
        <div className="shell">
          <div className="contact-grid">
          <section className="contact-panel" id="enquiry" aria-labelledby="enquiry-title">
            <div className="catalog-heading">
              <h2 id="enquiry-title">{t('common.sendEnquiry')}</h2>
              {status !== 'success' && <p>{t('contact.panelIntro')}</p>}
            </div>
            {status === 'success' ? (
              <div className="success" role="status">
                <h2>{t('contact.sentTitle')}</h2>
                <p>
                  We reply to {receipt.email} within the working day. If the job is
                  urgent, call the number on this page and quote the reference below.
                </p>
                <span className="success__ref">Reference {receipt.reference}</span>
                <p style={{ marginTop: 'var(--s-6)' }}>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => {
                      setStatus('idle');
                      setReceipt(null);
                    }}
                  >
                    {t('contact.sendAnother')}
                  </button>
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate>
                {submitError && (
                  <div className="alert" role="alert">
                    <Alert />
                    <div>
                      <strong>{t('contact.sendFailed')}</strong>
                      <div>{submitError}</div>
                    </div>
                  </div>
                )}

                <div className="form__row">
                  <div className="field" data-invalid={fieldState('name')}>
                    <label htmlFor="name">{t('contact.yourName')}</label>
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
                    <label htmlFor="email">{t('contact.email')}</label>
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
                      {t('contact.phone')} <span className="hint">{t('common.optional')}</span>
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
                    <label htmlFor="serviceSlug">{t('contact.serviceLabel')}</label>
                    <select
                      id="serviceSlug"
                      name="serviceSlug"
                      value={form.serviceSlug}
                      onChange={update('serviceSlug')}
                    >
                      <option value="">{t('contact.notSureYet')}</option>
                      {services.map((service) => (
                        <option key={service.slug} value={service.slug}>
                          {service.bookable === false ? `${service.name} (${t('contact.comingSoon')})` : service.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="field" data-invalid={fieldState('message')}>
                  <label htmlFor="message">{t('contact.theJob')}</label>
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
                    {t('contact.theJobHint')}
                  </p>
                  {errors.message && <p className="field__error" id="message-error">{errors.message}</p>}
                </div>

                <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', top: 'auto', width: '1px', height: '1px', overflow: 'hidden' }}>
                  <label>{t('contact.websiteHoneypot')}
                    <input name="website" type="text" tabIndex={-1} autoComplete="off" value={form.website} onChange={update('website')} />
                  </label>
                </div>

                <div className="form__submit">
                  <button type="submit" className="btn btn--burst" disabled={status === 'submitting'} onClick={handleBurstClick}>
                    {status === 'submitting' ? t('contact.sending') : t('contact.send')}
                    <span className="burst" aria-hidden="true">
                      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                        <span key={i} style={{ '--a': `${i * 45}deg` }} />
                      ))}
                    </span>
                  </button>
                  <p className="form__note">
                    {t('contact.privacyNote')}
                  </p>
                </div>
              </form>
            )}
          </section>

          <aside className="contact-options" aria-labelledby="contact-options-title">
            <div className="contact-panel">
              <div className="catalog-heading"><h2 id="contact-options-title">{t('contact.reachOffice')}</h2></div>
              <ul className="contact-methods">
                <li>
                  <span className="catalog-step"><Phone size={18} /></span>
                  <div><p>{t('contact.phone')}</p><a href="tel:+914012345678">+91 40 1234 5678</a></div>
                </li>
                <li>
                  <span className="catalog-step"><Inbox size={18} /></span>
                  <div><p>{t('contact.email')}</p><a href="mailto:hello@onmyassist.in">hello@onmyassist.in</a></div>
                </li>
                <li>
                  <span className="catalog-step"><Pin size={18} /></span>
                  <div><p>{t('mkt.office')}</p><address>{t('contact.officeAddress1')}<br />{t('contact.officeAddress2')}</address></div>
                </li>
              </ul>
            </div>
            <div className="contact-panel contact-panel--booking">
              <span className="contact-panel--booking__icon"><Calendar size={20} /></span>
              <h2>{t('contact.readyToBook')}</h2>
              <p>{t('contact.readyToBookText')}</p>
              <Link to="/services" className="btn btn--block contact-panel--booking__cta">{t('contact.browseServices')} <ArrowRight size={16} /></Link>
            </div>
          </aside>
        </div>
        </div>
      </section>
    </div>
  );
}
