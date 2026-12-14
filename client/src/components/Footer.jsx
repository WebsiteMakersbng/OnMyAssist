import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import Wordmark from './Wordmark.jsx';
import PolicyLinks from './PolicyLinks.jsx';
import { useServices } from '../useServices.js';
import { t, useLocale } from '../i18n.js';
import { Instagram, LinkedIn, Mail, Phone, Pin, XSocial, Youtube } from './Icons.jsx';

const socials = [
  { label: 'LinkedIn', slug: 'linkedin', Icon: LinkedIn },
  { label: 'Instagram', slug: 'instagram', Icon: Instagram },
  { label: 'YouTube', slug: 'youtube', Icon: Youtube },
  { label: 'X', slug: 'x', Icon: XSocial }
];

export default function Footer() {
  useLocale();
  const { services } = useServices();
  const canvasRef = useRef(null);

  // Particle constellation: dots drift, link to neighbours within
  // LINK px, and pull toward the pointer. Runs only while the footer
  // is on screen; reduced-motion users get one static frame.
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const root = cv.closest('.footer');
    const ctx = cv.getContext?.('2d');
    if (!root || !ctx) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const LINK = 132;
    let w = 0, h = 0, parts = [], raf = 0, live = false, timer;
    const mouse = { x: -9999, y: -9999 };
    const size = () => {
      const r = root.getBoundingClientRect();
      w = r.width; h = r.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(90, Math.max(28, Math.round((w * h) / 9000)));
      parts = Array.from({ length: n }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - .5) * .5, vy: (Math.random() - .5) * .5,
        r: Math.random() * 1.6 + .9,
      }));
    };
    const frame = () => {
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy;
        if (p.x < 0 || p.x > w) p.vx *= -1;
        if (p.y < 0 || p.y > h) p.vy *= -1;
        const dx = mouse.x - p.x, dy = mouse.y - p.y, d2 = dx * dx + dy * dy;
        if (d2 < 26000 && d2 > 1) { p.x += dx / d2 * 22; p.y += dy / d2 * 22; }
      }
      ctx.beginPath();
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          const dx = parts[i].x - parts[j].x, dy = parts[i].y - parts[j].y;
          if (dx * dx + dy * dy < LINK * LINK) {
            ctx.moveTo(parts[i].x, parts[i].y);
            ctx.lineTo(parts[j].x, parts[j].y);
          }
        }
      }
      ctx.strokeStyle = 'rgba(233, 188, 92, 0.045)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(240, 206, 128, 0.225)';
      for (const p of parts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (live) raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!live && !calm) { live = true; raf = requestAnimationFrame(frame); } };
    const stop = () => { live = false; cancelAnimationFrame(raf); };
    const onResize = () => { clearTimeout(timer); timer = setTimeout(() => { size(); if (calm) frame(); }, 160); };
    const onMove = (e) => { const r = root.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; };
    const onLeave = () => { mouse.x = mouse.y = -9999; };
    size();
    let observer;
    if (calm) frame();
    else if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((es) => es.forEach((e) => (e.isIntersecting ? start() : stop())), { threshold: 0 });
      observer.observe(root);
    } else start();
    const ro = 'ResizeObserver' in window ? new ResizeObserver(onResize) : null;
    ro?.observe(root);
    window.addEventListener('resize', onResize);
    root.addEventListener('pointermove', onMove, { passive: true });
    root.addEventListener('pointerleave', onLeave);
    return () => {
      stop();
      observer?.disconnect();
      ro?.disconnect();
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <footer className="footer">
      <canvas className="footer__constellation" ref={canvasRef} aria-hidden="true" />
      <div className="shell">
        <div className="footer__top">
          <div>
            <Wordmark />
            <p className="footer__blurb">
              {t('mkt.footerBlurb')}
            </p>
            <ul className="footer__social">
              {socials.map(({ label, slug, Icon }) => (
                <li key={label}>
                  <a href="#" className={`social-link social-link--${slug}`} aria-label={`OnMyAssist on ${label}`}>
                    <Icon size={16} />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('common.services')}</h3>
            <ul>
              {services.map((service) => (
                <li key={service.slug}>
                  <Link to={`/services#${service.slug}`}>{service.name}</Link>
                </li>
              ))}
              {services.length === 0 && (
                <li><Link to="/services">{t('common.driverAssist')}</Link></li>
              )}
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('mkt.company')}</h3>
            <ul>
              <li><Link to="/about">{t('common.aboutUs')}</Link></li>
              <li><Link to="/about#vetting">{t('mkt.howVettingWorks')}</Link></li>
              <li><Link to="/contact">{t('common.contact')}</Link></li>
            </ul>
          </div>

          <div className="footer__col">
            <h3>{t('common.signIn')}</h3>
            <ul>
              <li><Link to="/login?role=customer">{t('mkt.customers')}</Link></li>
              <li><Link to="/login?role=employee">{t('nav.drivers')}</Link></li>
              <li><Link to="/login?role=admin">{t('role.admin')}</Link></li>
            </ul>
          </div>

          <div className="footer__col footer__office">
            <h3>{t('mkt.office')}</h3>
            <ul>
              <li><Phone size={14} /><a href="tel:+914012345678">+91 40 1234 5678</a></li>
              <li><Mail size={14} /><a href="mailto:hello@onmyassist.in">hello@onmyassist.in</a></li>
              <li><Pin size={14} />{t('mkt.banjaraHills')}</li>
            </ul>
          </div>
        </div>

        <div className="footer__bottom">
          <span>© {new Date().getFullYear()} OnMyAssist. {t('mkt.servingHyderabad')}</span>
          <PolicyLinks />
          <span className="footer__credit">{t('mkt.photoCredit')}</span>
        </div>
      </div>
    </footer>
  );
}
