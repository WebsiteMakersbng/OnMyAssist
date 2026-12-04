import { Link } from 'react-router-dom';
import { ArrowRight } from '../components/Icons.jsx';

export default function DashboardMetric({ to, icon: Icon, label, value, detail, tone }) {
  const content = (
    <>
      <div className="admin-metric__top">
        <span className="admin-metric__icon"><Icon size={19} /></span>
        {to && <ArrowRight size={16} />}
      </div>
      <p>{label}</p>
      <strong>{value ?? '—'}</strong>
      <small>{detail}</small>
    </>
  );
  const className = tone ? `admin-metric admin-metric--${tone}` : 'admin-metric';

  return to ? <Link to={to} className={className}>{content}</Link> : <div className={className}>{content}</div>;
}
