import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import Header from './components/Header.jsx';
import Footer from './components/Footer.jsx';
import HomePage from './pages/HomePage.jsx';
import ServicesPage from './pages/ServicesPage.jsx';
import AboutPage from './pages/AboutPage.jsx';
import ContactPage from './pages/ContactPage.jsx';
import BookPage from './pages/BookPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';

const titles = {
  '/': 'OnMyAssist: vetted drivers, bodyguards, and home help',
  '/services': 'Services: OnMyAssist',
  '/about': 'About OnMyAssist',
  '/contact': 'Contact OnMyAssist',
  '/book': 'Book a service: OnMyAssist',
  '/login': 'Sign in: OnMyAssist',
  '/dashboard/customer': 'Customer dashboard: OnMyAssist',
  '/dashboard/employee': 'Employee dashboard: OnMyAssist',
  '/dashboard/admin': 'Admin dashboard: OnMyAssist',
  '/dashboard/admin/requests': 'Requests: OnMyAssist admin',
  '/dashboard/admin/employees': 'Employees: OnMyAssist admin',
  '/dashboard/admin/areas': 'Areas: OnMyAssist admin',
  '/dashboard/admin/services': 'Services: OnMyAssist admin'
};

function ScrollAndTitle() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const target = document.querySelector(hash);
      if (target) {
        target.scrollIntoView();
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  useEffect(() => {
    document.title = titles[pathname] || 'OnMyAssist';
  }, [pathname]);

  return null;
}

export default function App() {
  const { pathname } = useLocation();
  const isDashboard = /^\/dashboard\/(?:admin|customer|employee)(?:\/|$)/i.test(pathname);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <ScrollAndTitle />
      {!isDashboard && <Header />}
      <main id="main">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/book" element={<BookPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard/:role/:section?" element={<DashboardPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      {!isDashboard && <Footer />}
    </>
  );
}
