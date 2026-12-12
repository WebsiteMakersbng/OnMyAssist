// Shared loading announcement for dashboard panels (AUD-023). The label is
// exposed through role="status"; the skeleton rows are decorative.
export default function LoadingState({ label, rows = 3 }) {
  return (
    <div className="loading-state" role="status">
      <p className="muted">{label}</p>
      <div className="loading-state__rows" aria-hidden="true">
        {Array.from({ length: rows }).map((unused, index) => (
          <span key={index} />
        ))}
      </div>
    </div>
  );
}
