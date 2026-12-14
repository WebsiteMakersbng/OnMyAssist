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

export function PaymentCard({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="1.75" y="3.25" width="12.5" height="9.5" rx="2" />
      <path d="M2 6.5h12M4.5 10h2.25" />
    </Icon>
  );
}

export function Cash({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="1.75" y="4" width="12.5" height="8" rx="1.5" />
      <circle cx="8" cy="8" r="1.5" />
      <path d="M4 8h.01M12 8h.01" />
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

export function Help({ size = 16 }) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.1 6.4a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.8.6-.8 1.2v.2M8 11.4h.01" />
    </Icon>
  );
}

export function Flag({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M3.5 2.5v11" />
      <path d="M3.5 3h8L9.9 5.2l1.6 2.2h-8" />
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

export function User({ size = 16 }) {
  return (
    <Icon size={size}>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M2.75 13.5c.5-2.8 2.4-4.25 5.25-4.25s4.75 1.45 5.25 4.25" />
    </Icon>
  );
}

export function Users({ size = 16 }) {
  return (
    <Icon size={size}>
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M1.75 13.5c.4-2.5 2.15-3.75 4.25-3.75s3.85 1.25 4.25 3.75" />
      <circle cx="11.5" cy="6" r="1.75" />
      <path d="M11 9.75c1.75.25 3 1.45 3.25 3.75" />
    </Icon>
  );
}

export function Edit({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M11.2 2.45a1.55 1.55 0 0 1 2.2 2.2L5.55 12.5 2.25 13.75 3.5 10.45 11.2 2.45Z" />
      <path d="m9.6 4.05 2.2 2.2" />
    </Icon>
  );
}

export function Trash({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2.5 4.25h11M6 4.25V2.75c0-.55.45-1 1-1h2c.55 0 1 .45 1 1v1.5" />
      <path d="M4.25 4.25 4.9 13c.05.7.6 1.25 1.3 1.25h3.6c.7 0 1.25-.55 1.3-1.25l.65-8.75" />
      <path d="M6.75 7v4.5M9.25 7v4.5" />
    </Icon>
  );
}

export function Sliders({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
      <circle cx="5.5" cy="4.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="8" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="6.5" cy="11.5" r="1.3" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function Plus({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

export function Car({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2.25 11.5v-2.25c0-.4.3-.7.7-.7h.8l1.1-2.55c.2-.5.7-.9 1.25-.9h3.8c.55 0 1.05.4 1.25.9l1.1 2.55h.8c.4 0 .7.3.7.7V11.5" />
      <path d="M2.25 11.5h1.9M11.85 11.5h1.9" />
      <circle cx="5.1" cy="11.6" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="10.9" cy="11.6" r="1.15" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function Tag({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M2.5 2.5h5l6 6-5 5-6-6v-5Z" />
      <circle cx="5.4" cy="5.4" r="1.1" />
    </Icon>
  );
}

export function Mail({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="2" y="4" width="12" height="8" rx="1.5" />
      <path d="m2.6 5.4 5.4 3.7 5.4-3.7" />
    </Icon>
  );
}

export function Instagram({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="3" y="3" width="10" height="10" rx="3" />
      <circle cx="8" cy="8" r="2.6" />
      <path d="M11.15 4.85h.01" strokeWidth="1.8" />
    </Icon>
  );
}

export function Youtube({ size = 16 }) {
  return (
    <Icon size={size}>
      <rect x="2" y="4.5" width="12" height="7" rx="2" />
      <path d="M6.8 6.3 10.7 8l-3.9 1.7V6.3Z" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function XSocial({ size = 16 }) {
  return (
    <Icon size={size}>
      <path
        d="M3.8 3h1.9l2.7 3.7L11.6 3h1.9l-4.2 5 4.4 5.8h-1.9l-3-4-3.8 4.2H2.1l4.6-5.4L3.8 3Z"
        fill="currentColor"
        stroke="none"
      />
    </Icon>
  );
}

export function LinkedIn({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M4.98 3.5C4.98 4.88 3.87 6 2.5 6S0 4.88 0 3.5 1.12 1 2.5 1s2.48 1.12 2.48 2.5ZM.22 8.09h4.56V23H.22V8.09ZM8.34 8.09h4.37v2.04h.06c.61-1.15 2.1-2.37 4.32-2.37 4.62 0 5.47 3.04 5.47 7v8.24h-4.55v-7.3c0-1.74-.03-3.99-2.43-3.99-2.44 0-2.81 1.9-2.81 3.86V23H8.34V8.09Z" />
    </svg>
  );
}

export function Close({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="m3.75 3.75 8.5 8.5M12.25 3.75l-8.5 8.5" />
    </Icon>
  );
}

export function Bell({ size = 16 }) {
  return (
    <Icon size={size}>
      <path d="M8 2a4.25 4.25 0 0 0-4.25 4.25c0 3-.75 4-1.5 4.75h11.5c-.75-.75-1.5-1.75-1.5-4.75A4.25 4.25 0 0 0 8 2Z" />
      <path d="M6.75 13.25a1.5 1.5 0 0 0 2.5 0" />
    </Icon>
  );
}
