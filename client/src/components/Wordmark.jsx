import { Link } from 'react-router-dom';

export default function Wordmark() {
  return (
    <Link to="/" className="wordmark" aria-label="OnMyAssist home">
      <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="10" className="wordmark__tile" />
        <path
          d="m8.5 16.5 5 5 10-11"
          fill="none"
          stroke="#fff"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="24.5" cy="23.5" r="3" className="wordmark__dot" />
      </svg>
      <span>
        OnMy<span className="wordmark__accent">Assist</span>
      </span>
    </Link>
  );
}
