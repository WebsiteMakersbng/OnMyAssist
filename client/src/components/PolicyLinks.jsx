// Internal policy pages ship in every build, including production; a
// configured approved HTTPS URL still wins as the link href.
export const policyDraftsVisible = true;

const policies = [
  { path: '/privacy', label: 'Privacy policy', approvedUrl: import.meta.env.VITE_PRIVACY_POLICY_URL },
  { path: '/terms', label: 'Terms of service', approvedUrl: import.meta.env.VITE_TERMS_URL },
  { path: '/cancellation-refunds', label: 'Cancellation and refunds', approvedUrl: import.meta.env.VITE_REFUND_POLICY_URL }
];

function approvedUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* no approved link configured */ }
  return null;
}

// Visible policies with their resolved href (approved URL or the
// internal policy route), shared by PolicyLinks and the footer column.
export function visiblePolicies() {
  return policies
    .filter((policy) => approvedUrl(policy.approvedUrl) || policyDraftsVisible)
    .map((policy) => ({ path: policy.path, label: policy.label, href: approvedUrl(policy.approvedUrl) }));
}

export default function PolicyLinks({ keepPageOpen = false }) {
  const links = visiblePolicies();
  if (!links.length) return null;

  return (
    <nav aria-label="Policies" className="policy-links" lang="en">
      {links.map(({ path, label, href }) => (
        <a key={path} href={href || path} target={keepPageOpen ? '_blank' : undefined} rel={keepPageOpen ? 'noopener' : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}
