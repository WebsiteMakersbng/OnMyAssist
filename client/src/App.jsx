import { t, useLocale } from './i18n.js';
import { lazy, Suspense, useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import Header from './components/Header.jsx';
import Footer from './components/Footer.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import LoadingState from './components/LoadingState.jsx';
import { policyDraftsVisible } from './components/PolicyLinks.jsx';
import HomePage from './pages/HomePage.jsx';
import { applyRouteMeta } from './seo.js';

// Route splitting: the home page ships in the first chunk; every other
// page (and, through DashboardPage, all three dashboards plus Leaflet via
// the booking flow's own dynamic import) loads only when its route is
// visited. A failed chunk load lands in the boundary below, not a blank
// page.
const ServicesPage = lazy(() => import('./pages/ServicesPage.jsx'));
const AboutPage = lazy(() => import('./pages/AboutPage.jsx'));
const ContactPage = lazy(() => import('./pages/ContactPage.jsx'));
const BookPage = lazy(() => import('./pages/BookPage.jsx'));
const ApplyPage = lazy(() => import('./pages/ApplyPage.jsx'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const DashboardPage = lazy(() => import('./pages/DashboardPage.jsx'));
const PolicyPage = lazy(() => import('./pages/PolicyPage.jsx'));

const titles = {
  get '/'() { return t('title.home'); },
  get '/services'() { return t('title.services'); },
  get '/about'() { return t('title.about'); },
  get '/contact'() { return t('title.contact'); },
  get '/book'() { return t('title.book'); },
  get '/apply'() { return t('title.apply'); },
  get '/login'() { return t('title.signIn'); },
  '/privacy': 'Privacy policy draft | OnMyAssist',
  '/terms': 'Terms of service draft | OnMyAssist',
  '/cancellation-refunds': 'Cancellation and refunds draft | OnMyAssist',
  get '/dashboard/customer'() { return t('title.customerDashboard'); },
  get '/dashboard/customer/current'() { return t('title.currentBookings'); },
  get '/dashboard/customer/history'() { return t('title.bookingHistory'); },
  get '/dashboard/customer/contacts'() { return t('title.savedContacts'); },
  get '/dashboard/customer/profile'() { return t('title.yourProfile'); },
  get '/dashboard/employee'() { return t('title.driverDashboard'); },
  get '/dashboard/employee/offers'() { return t('title.newJobOffers'); },
  get '/dashboard/employee/open'() { return t('title.openJobs'); },
  get '/dashboard/employee/current'() { return t('title.currentJobs'); },
  get '/dashboard/employee/availability'() { return t('title.availability'); },
  get '/dashboard/employee/history'() { return t('title.jobHistory'); },
  get '/dashboard/employee/profile'() { return t('title.yourProfile'); },
  get '/dashboard/admin'() { return t('title.adminDashboard'); },
  get '/dashboard/admin/requests'() { return t('title.adminRequests'); },
  get '/dashboard/admin/employees'() { return t('title.adminDrivers'); },
  get '/dashboard/admin/payouts'() { return t('title.adminPayouts'); },
  get '/dashboard/admin/areas'() { return t('title.adminAreas'); },
  get '/dashboard/admin/services'() { return t('title.adminServices'); },
  get '/dashboard/admin/hiring'() { return t('title.adminHiring'); },
  get '/dashboard/admin/profile'() { return t('title.adminProfile'); },
};

function ScrollAndTitle() {
  const locale = useLocale();
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        if (target.tabIndex === -1 && target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
        target.scrollIntoView();
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  useEffect(() => {
    document.title = titles[pathname] || t('title.brand');
    applyRouteMeta(pathname);
    if (!window.location.hash) document.getElementById('dashboard-heading')?.focus({ preventScroll: true });
  }, [pathname, locale]);

  return null;
}

export default function App() {
  useLocale();
  const { pathname } = useLocation();
  const isDashboard = /^\/dashboard\/(?:admin|customer|driver|employee)(?:\/|$)/i.test(pathname);

  return (
    <>
      <a className="skip-link" href="#main">
        {t('mkt.skipToContent')}
      </a>
      <ScrollAndTitle />
      {!isDashboard && <Header />}
      <main id="main" tabIndex={-1} className={isDashboard ? undefined : 'public-main'}>
        <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<LoadingState label={t('common.loadingEllipsis')} />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/services" element={<ServicesPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/book" element={<BookPage />} />
              <Route path="/apply" element={<ApplyPage />} />
              <Route path="/login" element={<LoginPage />} />
              {policyDraftsVisible && (
                <>
                  <Route path="/privacy" element={<PolicyPage policy="privacy" />} />
                  <Route path="/terms" element={<PolicyPage policy="terms" />} />
                  <Route path="/cancellation-refunds" element={<PolicyPage policy="refunds" />} />
                </>
              )}
              <Route path="/dashboard/:role/:section?" element={<DashboardPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      {!isDashboard && <Footer />}
    </>
  );
}
