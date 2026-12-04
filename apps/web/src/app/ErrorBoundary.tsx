import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n';

/** Full screen shown when the app fails to draw. Uses no router, store, or database. */
export function CrashScreen() {
  return (
    <main className="crash" role="alert">
      <p>{t.crash.message}</p>
      <button type="button" className="button" onClick={() => window.location.reload()}>
        {t.crash.reload}
      </button>
    </main>
  );
}

interface ErrorBoundaryState {
  failed: boolean;
}

/** Top-level boundary: any error while drawing shows `CrashScreen` instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Nothing is sent anywhere: the app has no error reporting by design.
  }

  render(): ReactNode {
    return this.state.failed ? <CrashScreen /> : this.props.children;
  }
}
