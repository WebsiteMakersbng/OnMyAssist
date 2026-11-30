function Icon({ size, children }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ArrowRight({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2.5 8h10M9 4.5 12.5 8 9 11.5" />
    </Icon>
  );
}

export function Check({ size = 14 }) {
  return (
    <Icon size={size}>
      <path d="m3 8.5 3.2 3L13 4.5" strokeWidth="1.8" />
    </Icon>
  );
}

export function Shield({ size = 15 }) {
  return (
    <Icon size={size}>
      <path d="M8 1.75 3.25 3.5v4.2c0 2.9 2 5.05 4.75 6.05 2.75-1 4.75-3.15 4.75-6.05V3.5L8 1.75Z" />
      <path d="m5.9 7.9 1.5 1.45 2.8-2.9" />
    </Icon>
  );
}

export function Clock({ size = 15 }) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.5V8l2.4 1.6" />
    </Icon>
  );
}

export function Pin({ size = 15 }) {
  return (
    <Icon size={size}>
      <path d="M8 14.2s4.6-4.05 4.6-7.45a4.6 4.6 0 1 0-9.2 0C3.4 10.15 8 14.2 8 14.2Z" />
      <circle cx="8" cy="6.6" r="1.7" />
    </Icon>
  );
}

export function Alert({ size = 16 }) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.9v3.6M8 11h.01" />
    </Icon>
  );
}

export function Calendar({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="2.25" y="3.25" width="11.5" height="10.5" rx="2" />
      <path d="M2.5 6.5h11M5.5 1.75v2.5M10.5 1.75v2.5" />
    </Icon>
  );
}

export function Phone({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M4.2 2.25h2l1 3-1.4 1.05a8.2 8.2 0 0 0 3.9 3.9L10.75 8.8l3 1v2a1.9 1.9 0 0 1-2 1.95A10.3 10.3 0 0 1 2.25 4.25a1.9 1.9 0 0 1 1.95-2Z" />
    </Icon>
  );
}

export function IdCard({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="1.75" y="3" width="12.5" height="10" rx="2" />
      <circle cx="5.5" cy="7" r="1.4" />
      <path d="M3.6 10.6c.4-1.7 3.4-1.7 3.8 0M9.5 6.5h2.5M9.5 9.5h2.5" />
    </Icon>
  );
}

export function Search({ size = 16 }) {
  return (
    <Icon size={size}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.4 10.4 3.35 3.35" />
    </Icon>
  );
}

export function Star({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="m8 1.9 1.85 3.8 4.15.6-3 2.9.7 4.15L8 11.4l-3.7 1.95.7-4.15-3-2.9 4.15-.6L8 1.9Z" />
    </Icon>
  );
}

export function Refresh({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M13.25 7A5.3 5.3 0 0 0 3.6 5M2.75 9a5.3 5.3 0 0 0 9.65 2" />
      <path d="M3.25 2.25V5.3H6.3M12.75 13.75V10.7H9.7" />
    </Icon>
  );
}

export function Briefcase({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="1.75" y="4.75" width="12.5" height="8.75" rx="2" />
      <path d="M5.75 4.5V3.75c0-.8.6-1.5 1.5-1.5h1.5c.9 0 1.5.7 1.5 1.5v.75M2 8.5h12" />
    </Icon>
  );
}

export function Chevron({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="m3.75 6 4.25 4.25L12.25 6" />
    </Icon>
  );
}

export function Inbox({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2 9.25 3.9 3.6c.2-.5.65-.85 1.2-.85h5.8c.55 0 1 .35 1.2.85L14 9.25v2.5c0 .85-.65 1.5-1.5 1.5h-9c-.85 0-1.5-.65-1.5-1.5v-2.5Z" />
      <path d="M2.25 9.25H5.5L6.5 11h3l1-1.75h3.25" />
    </Icon>
  );
}
