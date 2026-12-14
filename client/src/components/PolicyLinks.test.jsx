import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PolicyLinks, { policyDraftsVisible, visiblePolicies } from './PolicyLinks.jsx';

afterEach(cleanup);

describe('PolicyLinks', () => {
  it('always shows all three policies, including in production builds', () => {
    expect(policyDraftsVisible).toBe(true);
    const policies = visiblePolicies();
    expect(policies.map((p) => p.label)).toEqual([
      'Privacy policy',
      'Terms of service',
      'Cancellation and refunds'
    ]);
    expect(policies.map((p) => p.path)).toEqual(['/privacy', '/terms', '/cancellation-refunds']);
  });

  it('falls back to the internal path when no approved URL is configured', () => {
    const { container } = render(<PolicyLinks />);
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/privacy', '/terms', '/cancellation-refunds']);
  });
});
