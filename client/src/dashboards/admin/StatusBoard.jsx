import { t, useLocale } from '../../i18n.js';
import { Link } from 'react-router-dom';
import { STATUS_LABELS } from './sections.js';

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
      return <Link key={status} data-stage={status}
        aria-current={params && (params.get('status') || 'all') === status ? 'page' : undefined}
        to={{ pathname: '/dashboard/admin/requests', search: next.toString() }}>
        <span>{label}</span><strong>{counts[status] || 0}</strong>
      </Link>;
    })}
  </nav>;
}
