import { Link } from 'react-router-dom';

// Shared first-run empty state (AUD-062): a title, one line of guidance, and
// one real next step. Pass actionTo for a link or onAction for a button.
export default function EmptyState({ title, guidance, actionLabel, actionTo, onAction }) {
  return (
    <div className="empty-state">
      <p className="empty-state__title">{title}</p>
      {guidance && <p className="empty-state__guidance">{guidance}</p>}
      {actionLabel && actionTo && (
        <Link className="btn btn--small empty-state__action" to={actionTo}>
          {actionLabel}
        </Link>
      )}
      {actionLabel && !actionTo && onAction && (
        <button type="button" className="btn btn--small empty-state__action" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
