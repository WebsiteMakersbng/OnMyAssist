export const policyDraftsVisible = import.meta.env.DEV || import.meta.env.VITE_SHOW_POLICY_DRAFTS === 'true';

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

export default function PolicyLinks({ keepPageOpen = false }) {
  const links = policies.filter((policy) => approvedUrl(policy.approvedUrl) || policyDraftsVisible);
  if (!links.length) return null;

  return (
    <nav aria-label="Policies" className="policy-links" lang="en">
      {links.map(({ path, label, approvedUrl: url }) => {
        const href = approvedUrl(url);
        return (
          <a key={path} href={href || path} target={keepPageOpen ? '_blank' : undefined} rel={keepPageOpen ? 'noopener' : undefined}>
            {label}{href ? '' : ' draft'}
          </a>
        );
      })}
    </nav>
  );
}
