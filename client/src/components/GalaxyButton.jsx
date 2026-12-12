import { Link } from 'react-router-dom';

const RING_STARS = Array.from({ length: 16 }, (_, i) => i);

// Primary call-to-action button with the galaxy star treatment.
// Renders a router Link when `to` is given, otherwise a real button.
export default function GalaxyButton({
  to,
  type = 'button',
  onClick,
  disabled = false,
  className = '',
  ariaLabel,
  children
}) {
  const content = (
    <>
      <span className="spark" aria-hidden="true" />
      <span className="backdrop" aria-hidden="true" />
      <span className="galaxy__container" aria-hidden="true">
        <span className="star star--static" />
        <span className="star star--static" />
        <span className="star star--static" />
        <span className="star star--static" />
      </span>
      <span className="galaxy" aria-hidden="true">
        <span className="galaxy__ring">
          {RING_STARS.map((i) => (
            <span key={i} className="star" style={{ '--i': i }} />
          ))}
        </span>
      </span>
      <span className="galaxy__text">{children}</span>
    </>
  );
  const classes = `btn galaxy__btn ${className}`.trim();

  return (
    <span className="galaxy-button">
      {to ? (
        <Link to={to} className={classes} aria-label={ariaLabel} onClick={onClick}>
          {content}
        </Link>
      ) : (
        <button
          type={type}
          className={classes}
          disabled={disabled}
          aria-label={ariaLabel}
          onClick={onClick}
        >
          {content}
        </button>
      )}
      <span className="bodydrop" aria-hidden="true" />
    </span>
  );
}
