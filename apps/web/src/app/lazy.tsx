import { isRecord } from '@balance/core';
import {
  Component,
  Suspense,
  isValidElement,
  use,
  type ComponentType,
  type ReactNode,
} from 'react';
import { loadLazyCopy, t } from '../i18n';
import { inBackground } from './background';
import { useAfter } from './use-after';

/** Wait before showing the loading text, so a fast chunk load does not flash it. */
export const LOADING_DELAY_MS = 150;

/** A screen chunk could not be fetched or parsed (offline without a cached copy, bad deploy). */
class ChunkLoadError extends Error {
  override name = 'ChunkLoadError';
}

/** Loading placeholder. The status region is always there; its text appears after a short delay. */
function LoadingFallback() {
  const visible = useAfter(LOADING_DELAY_MS);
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

/** Each screen component to the load of its chunk or its parts, for `screensReady`. */
const screenLoads = new WeakMap<object, () => Promise<unknown>>();

/**
 * A lazy part of a screen (a sheet) that must also open offline, such as Delete: it is fetched
 * with the screens after the first load. Returns `load` for `React.lazy`.
 */
export function preloaded<T>(load: () => Promise<T>): () => Promise<T> {
  loaders.push(load);
  return load;
}

/**
 * Marks a promise with its result once it settles, in the fields that React's `use` reads first.
 * So `use` of a chunk that has loaded (preloaded, or seen before) draws at once, with no suspend.
 */
function readAtOnce<T>(promise: Promise<T>): Promise<T> {
  const fields: object = promise;
  promise.then(
    (value) => {
      Object.assign(fields, { status: 'fulfilled', value });
    },
    (reason: unknown) => {
      Object.assign(fields, { status: 'rejected', reason });
    },
  );
  return promise;
}

/**
 * A screen that is fetched on first use. It needs no props from the route table.
 * Every lazy chunk is in the service worker precache, so this also works offline.
 */
export function lazyScreen(
  loadScreen: Loader,
  options: {
    /** Loads what the screen shows, so it moves in whole rather than filling in after. */
    prepare?: () => Promise<unknown>;
  } = {},
): ComponentType {
  // The copy of the screens that load on first use (i18n/en.lazy.ts) comes first: some of their
  // modules read it as they load.
  let pending: Promise<{ default: Screen }> | null = null;
  const load = () => {
    pending ??= readAtOnce(
      loadLazyCopy()
        .then(loadScreen)
        .catch((cause: unknown) => {
          throw new ChunkLoadError('Screen chunk failed to load', { cause });
        }),
    );
    return pending;
  };
  // A failed preload is forgotten, so the screen tries again when it is opened.
  loaders.push(() =>
    load().catch((cause: unknown) => {
      pending = null;
      throw cause;
    }),
  );
  function Loaded() {
    const { default: Screen } = use(load());
    return <Screen />;
  }
  function LazyScreen() {
    return (
      <LazyBoundary
        onRetry={() => {
          // A failed load is kept until the person asks again; then it is fetched again.
          pending = null;
        }}
      >
        {() => (
          <Suspense fallback={<LoadingFallback />}>
            <Loaded />
          </Suspense>
        )}
      </LazyBoundary>
    );
  }
  screenLoads.set(LazyScreen, () => Promise.all([load(), options.prepare?.()]));
  return LazyScreen;
}

/**
 * A part of the page fetched on first use, like React.lazy, except that once its chunk has loaded
 * it draws at once instead of waiting one frame with nothing on screen. A screen move takes that
 * frame as its new picture, so with React.lazy a panel would slide in blank. `preload` fetches it.
 */
export function partOnUse<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
): ComponentType<P> & { preload: () => Promise<unknown> } {
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const preload = () => {
    pending ??= readAtOnce(load());
    return pending;
  };
  function Part(props: P) {
    const { default: Shown } = use(preload());
    return <Shown {...props} />;
  }
  return Object.assign(Part, { preload });
}

/**
 * A screen of the first load that shows parts fetched on first use. `prepare` fetches them before
 * the screen is drawn (`screensReady`), so it moves in whole, and otherwise with the other screens
 * after the page has loaded. So the start page never waits behind them.
 */
export function prepareScreen(screen: ComponentType, prepare: () => Promise<unknown>): void {
  loaders.push(prepare);
  screenLoads.set(screen, prepare);
}

/**
 * Resolves once every screen among `elements` has its chunk and its parts (at once for any other
 * element).
 * The router waits for it before a screen slides in, so the slide shows the screen, not a blank.
 * A failed load resolves too: the screen shows its own retry.
 */
export function screensReady(elements: readonly ReactNode[]): Promise<void> {
  const loads = elements.map((element) =>
    isValidElement(element) && typeof element.type !== 'string'
      ? (screenLoads.get(element.type)?.() ?? Promise.resolve())
      : Promise.resolve(),
  );
  return Promise.all(loads).then(
    () => undefined,
    () => undefined,
  );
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
  const connection = 'connection' in navigator ? navigator.connection : undefined;
  if (isRecord(connection) && connection.saveData === true) return;
  const start = () => {
    const run = () => inBackground(preloadScreens());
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
