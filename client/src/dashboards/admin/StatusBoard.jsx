import { t, useLocale } from '../../i18n.js';
import { Link } from 'react-router-dom';
import { Check, Clock, Close, Inbox, Refresh, User } from '../../components/Icons.jsx';
import { STATUS_LABELS } from './sections.js';

const STAGE_ICONS = {
  all: Inbox,
  new: User,
  assigned: Clock,
  accepted: Check,
  in_progress: Refresh,
  completed: Check,
  cancelled: Close
};

export default function StatusBoard({ requests, params }) {
  useLocale();
  const counts = { all: requests.length };
  for (const request of requests) counts[request.status] = (counts[request.status] || 0) + 1;
  return <nav className="dispatch-stages" aria-label={t('statusBoard.filtersLabel')}>
    {Object.entries({ all: t('statusBoard.allRequests'), ...STATUS_LABELS }).map(([status, label]) => {
      const next = new URLSearchParams(params);
      next.delete('ready');
      if (status === 'all') next.delete('status');
      else next.set('status', status);
      const Icon = STAGE_ICONS[status] || Inbox;
      return <Link key={status} data-stage={status}
        aria-current={params && (params.get('status') || 'all') === status ? 'page' : undefined}
        to={{ pathname: '/dashboard/admin/requests', search: next.toString() }}>
        <span className="dispatch-stages__icon"><Icon size={20} /></span>
        <span className="dispatch-stages__label">{label}</span>
        <strong>{counts[status] || 0}</strong>
      </Link>;
    })}
  </nav>;
}
