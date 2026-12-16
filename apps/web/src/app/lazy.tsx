import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { loadLazyCopy, t } from '../i18n';

/** Wait before showing the loading text, so a fast chunk load does not flash it. */
export const LOADING_DELAY_MS = 150;

/** A screen chunk could not be fetched or parsed (offline without a cached copy, bad deploy). */
class ChunkLoadError extends Error {
  override name = 'ChunkLoadError';
}

/** Loading placeholder. The status region is always there; its text appears after a short delay. */
function LoadingFallback() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(true), LOADING_DELAY_MS);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div role="status" className="lazy-status">
      {visible ? (
        <>
          <span className="sr-only">{t.common.loading}</span>
          <div className="skeleton" aria-hidden="true">
            <div className="skeleton__row skeleton__row--title" />
            <div className="skeleton__row skeleton__row--card" />
            <div className="skeleton__row skeleton__row--card" />
            <div className="skeleton__row skeleton__row--card" />
          </div>
        </>
      ) : null}
    </div>
  );
}

interface BoundaryProps {
  /** A function, so a retry draws with the screen made after the failure. */
  children: () => ReactNode;
  onRetry: () => void;
}

interface BoundaryState {
  error: Error | null;
}

/**
 * Shared boundary for lazy screens. A failed chunk load shows a plain message with a retry.
 * Any other error is thrown again so the route error screen handles it as before.
 */
class LazyBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  private retry = () => {
    this.props.onRetry();
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children();
    if (!(error instanceof ChunkLoadError)) throw error;
    return (
      <div role="alert" className="lazy-error">
        <p>{t.lazy.failed}</p>
        <button type="button" className="button" onClick={this.retry}>
          {t.common.tryAgain}
        </button>
      </div>
    );
  }
}

/** Route screens take no route props; a few have optional test-only props. */
type Screen = ComponentType<{ tapWindowMs?: number }>;
type Loader = () => Promise<{ default: Screen }>;

const loaders: (() => Promise<unknown>)[] = [];

/**
 * A lazy part of a screen (a sheet) that must also open offline, such as Delete: it is fetched
 * with the screens after the first load. Returns `load` for `React.lazy`.
 */
export function preloaded<T>(load: () => Promise<T>): () => Promise<T> {
  loaders.push(load);
  return load;
}

/**
 * A screen that is fetched on first use. It needs no props from the route table.
 * Every lazy chunk is in the service worker precache, so this also works offline.
 */
export function lazyScreen(loadScreen: Loader): ComponentType {
  // The copy of the screens that load on first use (i18n/en.lazy.ts) comes first: some of their
  // modules read it as they load.
  const load = () => loadLazyCopy().then(loadScreen);
  loaders.push(load);
  const make = () =>
    lazy(() =>
      load().catch((cause: unknown) => {
        throw new ChunkLoadError('Screen chunk failed to load', { cause });
      }),
    );
  // React caches a rejected lazy forever, so a retry makes a new one.
  let Screen = make();
  return function LazyScreen() {
    return (
      <LazyBoundary
        onRetry={() => {
          Screen = make();
        }}
      >
        {() => (
          <Suspense fallback={<LoadingFallback />}>
            <Screen />
          </Suspense>
        )}
      </LazyBoundary>
    );
  };
}

/** Name of the performance mark set when every lazy chunk has been tried. The e2e tests wait for it. */
export const SCREENS_PRELOADED_MARK = 'balance:screens-preloaded';

/** Resolves at once when the browser is online, otherwise at its next `online` event. */
function whenOnline(): Promise<void> {
  if (navigator.onLine) return Promise.resolve();
  return new Promise((resolve) => {
    window.addEventListener('online', () => resolve(), { once: true });
  });
}

/**
 * Fetch every lazy chunk, one after another, so a screen never opened yet still opens if the
 * connection drops. This matters in the first visit, before the service worker controls the page.
 * It waits while the browser is offline, so no request is made that can only fail.
 * A failure is ignored here: the screen tries again when it is opened.
 */
export async function preloadScreens(): Promise<void> {
  for (const load of loaders) {
    await whenOnline();
    try {
      await load();
    } catch {
      // A bad network: nothing to do now.
    }
  }
  performance.mark(SCREENS_PRELOADED_MARK);
}

/**
 * How long after the load event the screens start to download. The first screen is still drawing
 * its largest text then: fetching some forty chunks at the same time made the start page's largest
 * paint late on a slow phone (Lighthouse performance 0.66 at release).
 */
const PRELOAD_DELAY_MS = 1500;

/** Start `preloadScreens` a little after the page has loaded, when the browser is idle. Skipped on Save-Data. */
export function preloadScreensWhenIdle(): void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  const start = () => {
    const run = () => void preloadScreens();
    const idle = () => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 5000 });
      } else {
        run();
      }
    };
    setTimeout(idle, PRELOAD_DELAY_MS);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
