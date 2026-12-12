import { Component } from 'react';

// Recovery boundary (production-readiness P1.3): a render error or a failed
// lazy-chunk load must never become a white screen. "Try again" resets the
// boundary (navigation also resets it via resetKey); a chunk-load failure
// from a stale deployed shell can only be fixed by reloading, so that case
// says so. The server receives only a category so booking details and stack
// traces stay in the browser.
export function isChunkLoadError(error) {
  const message = `${error?.name || ''} ${error?.message || ''}`;
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(message);
}

export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (import.meta.env.PROD) {
      fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        keepalive: true,
        body: JSON.stringify({ kind: isChunkLoadError(error) ? 'chunk_load' : 'render' })
      }).catch(() => {});
    } else {
      console.error('OnMyAssist client error:', error);
    }
  }

  componentDidUpdate(prevProps) {
    // Navigating to a new route (or a parent forcing a retry) clears a
    // tripped boundary instead of trapping the user on the fallback.
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const staleShell = isChunkLoadError(error);
    return (
      <div className="shell" role="alert" style={{ paddingBlock: '4rem' }}>
        <h1>{staleShell ? 'This page could not finish loading' : 'Something went wrong'}</h1>
        <p>
          {staleShell
            ? 'Reload the page to fetch its latest files.'
            : 'Please try again or return to the home page.'}
        </p>
        <p style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          {staleShell ? (
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Reload the page
            </button>
          ) : (
            <button type="button" className="btn" onClick={this.reset}>
              Try again
            </button>
          )}
          <a href="/" className="btn btn--ghost">
            Go to the home page
          </a>
        </p>
      </div>
    );
  }
}
