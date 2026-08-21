import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  readonly children: ReactNode;
  /** Hook for an error reporter once one is configured. */
  readonly onError?: (error: Error, info: ErrorInfo) => void;
}

interface State {
  readonly error: Error | null;
}

/**
 * Catches a render crash and offers a way out.
 *
 * Without it, one thrown render leaves a blank page. The user's only clue is
 * that the site is broken, and reloading is their only option — which loses any
 * comparison they were reading.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
    console.error('[BuySmart] render crash', error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="shell">
        <div className="card empty" role="alert">
          <h3>Something broke</h3>
          <p>
            Buy Smart hit an unexpected error. Your watchlist is safe — reloading will pick up
            where you left off.
          </p>
          <button
            className="btn"
            type="button"
            style={{ marginTop: 16 }}
            onClick={() => { window.location.reload(); }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
