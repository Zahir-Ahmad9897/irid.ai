import React from 'react';
import { isChunkLoadError } from '../lib/chunk-error.js';

// FR-UI-CRASH-001: a rendering error in one page must not blank the whole
// application. The boundary shows a recovery panel, keeps the shell (sidebar,
// header) usable and resets when the user navigates (App passes the pathname
// as `resetKey`). A failed lazy chunk usually means a new release was deployed
// while the tab was open, so that case offers a full reload instead.
// Error details are not shown or sent anywhere: they may contain user data.

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(previousProps) {
    if (this.state.error && previousProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const updated = isChunkLoadError(error);
    return (
      <section role="alert" aria-labelledby="page-error-title" className="mx-auto my-xl max-w-xl rounded-lg border border-outline-variant bg-surface p-lg text-on-surface">
        <h1 id="page-error-title" className="text-headline-sm font-semibold">
          {updated ? 'A new version is available' : 'This page could not be shown'}
        </h1>
        <p className="mt-sm text-body-sm text-on-surface-variant">
          {updated
            ? 'The application was updated while this tab was open. Reload to continue; unsaved changes on this page may be lost.'
            : 'Something went wrong while showing this page. Your other pages still work. Try again, or go back to the start page.'}
        </p>
        <div className="mt-md flex flex-wrap gap-sm">
          {updated ? (
            <button type="button" className="btn-primary" onClick={() => window.location.reload()}>Reload</button>
          ) : (
            <>
              <button type="button" className="btn-primary" onClick={() => this.setState({ error: null })}>Try again</button>
              <a href="/" className="btn-secondary">Go to start page</a>
            </>
          )}
        </div>
      </section>
    );
  }
}
