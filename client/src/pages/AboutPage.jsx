import { Calendar, Check, IdCard, Phone, Pin, Shield } from '../components/Icons.jsx';
import './about.css';
import { t, useLocale } from '../i18n.js';

const practices = [
  { icon: IdCard, get title() { return t('services.inPersonInterviews'); }, get body() { return t('about.practiceInterviewsText'); } },
  { icon: Shield, get title() { return t('services.supervisedTrialJobs'); }, get body() { return t('about.practiceTrialText'); } },
  { icon: Phone, get title() { return t('about.practiceCoordinatorTitle'); }, get body() { return t('about.practiceCoordinatorText'); } },
  { icon: Calendar, get title() { return t('about.practiceClearTitle'); }, get body() { return t('about.practiceClearText'); } },
  { icon: Check, get title() { return t('about.practiceFollowupTitle'); }, get body() { return t('about.practiceFollowupText'); } },
  { icon: Pin, get title() { return t('about.practiceLocalTitle'); }, get body() { return t('about.practiceLocalText'); } }
];

export default function AboutPage() {
  useLocale();
  return (
    <div className="about-page">
      <div className="shell">
        <header className="about-section" id="our-story" aria-labelledby="about-story-title">
          <div className="about-story">
            <img src="/images/about-office.jpg" alt={t('about.officePhotoAlt')} width="1400" height="935" fetchPriority="high" />
            <div>
              <p className="about-kicker">{t('about.ourStory')}</p>
              <h1 id="about-story-title">{t('about.startedTitle')}</h1>
              <p>{t('about.startedText')}</p>
              <p>{t('about.todayText')}</p>
            </div>
          </div>
          <dl className="about-facts">
            <div><dt>{t('about.whereWeWork')}</dt><dd>{t('about.hyderabad')}</dd></div>
            <div><dt>{t('about.pointOfContact')}</dt><dd>{t('about.oneCoordinator')}</dd></div>
            <div><dt>{t('about.officeAvailability')}</dt><dd>{t('about.sevenDaysWeek')}</dd></div>
          </dl>
        </header>
      </div>

      <section className="about-section about-vetting" id="vetting" aria-labelledby="about-vetting-title">
        <div className="shell">
          <div className="about-heading">
            <p className="about-kicker">{t('about.howWeWork')}</p>
            <h2 id="about-vetting-title">{t('about.whatToExpect')}</h2>
          </div>
          <ul className="about-practices">
            {practices.map(({ icon: Icon, title, body }) => (
              <li key={title}>
                <span><Icon size={21} /></span>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
