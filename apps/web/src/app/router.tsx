import {
  Component,
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';

/*
 * The app's router: a route table matched against the address, links, and the History API. It
 * keeps the API the screens already use (the names of react-router), so a screen reads
 * `useLocation`, `useParams` and `useNavigate` as before. Paths are absolute; a `:name` segment is
 * a parameter and `*` matches anything. The browser router keeps its entries in `history.state`;
 * the memory router (tests) keeps them in a list.
 */

export interface Location {
  pathname: string;
  search: string;
  hash: string;
  state: unknown;
  /** A new key for each entry, so two visits to one path differ. */
  key: string;
}

export type NavigationType = 'POP' | 'PUSH' | 'REPLACE';

export interface RouteObject {
  path?: string;
  element?: ReactNode;
  /** Shown instead of this route's subtree when it throws while rendering. */
  errorElement?: ReactNode;
  children?: RouteObject[];
}

export type To = string | { pathname: string; search?: string; hash?: string };
export interface NavigateOptions {
  replace?: boolean;
  state?: unknown;
}
export type NavigateFunction = {
  (to: To, options?: NavigateOptions): Promise<void>;
  (delta: number): Promise<void>;
};

interface RouterState {
  location: Location;
  historyAction: NavigationType;
}

/** Where entries live: the browser's history, or a list in memory. */
interface Entries {
  current(): Location;
  push(location: Location): void;
  replace(location: Location): void;
  go(delta: number): void;
  /** Puts the window at the top, for a new screen. */
  toTop(): void;
  /** Calls back after a move that `go` or the browser made; `animated` when the browser drew one. */
  listen(onPop: (animated: boolean) => void): () => void;
}

const newKey = () => Math.random().toString(36).slice(2, 10);

function parseTo(to: To, state: unknown = null): Location {
  if (typeof to !== 'string') return { search: '', hash: '', ...to, state, key: newKey() };
  const [beforeHash = '', hash = ''] = to.split(/(?=#)/);
  const [pathname = '', search = ''] = beforeHash.split(/(?=\?)/);
  return { pathname: pathname || '/', search, hash, state, key: newKey() };
}

export const pathOf = (l: Pick<Location, 'pathname' | 'search' | 'hash'>) =>
  l.pathname + l.search + l.hash;

function browserEntries(): Entries {
  const read = (): Location => {
    const kept = (window.history.state ?? {}) as { key?: string; state?: unknown };
    const { pathname, search, hash } = window.location;
    return { pathname, search, hash, state: kept.state ?? null, key: kept.key ?? 'default' };
  };
  const write = (l: Location) => ({ key: l.key, state: l.state });
  return {
    current: read,
    push: (l) => window.history.pushState(write(l), '', pathOf(l)),
    replace: (l) => window.history.replaceState(write(l), '', pathOf(l)),
    go: (delta) => window.history.go(delta),
    toTop: () => window.scrollTo(0, 0),
    listen: (onPop) => {
      // A swipe back on a phone already slides the page: do not slide it a second time.
      const pop = (event: PopStateEvent) => onPop(event.hasUAVisualTransition);
      window.addEventListener('popstate', pop);
      return () => window.removeEventListener('popstate', pop);
    },
  };
}

function memoryEntries(initial: (string | Partial<Location>)[]): Entries {
  const list = (initial.length > 0 ? initial : ['/']).map((e, i) =>
    typeof e === 'string'
      ? { ...parseTo(e), key: i === 0 ? 'default' : newKey() }
      : { ...parseTo(e.pathname ?? '/', e.state ?? null), key: 'default' },
  );
  let index = list.length - 1;
  const listeners = new Set<(animated: boolean) => void>();
  return {
    current: () => list[index] as Location,
    push: (l) => {
      list.splice(index + 1, list.length, l);
      index = list.length - 1;
    },
    replace: (l) => {
      list[index] = l;
    },
    toTop: () => undefined,
    go: (delta) => {
      const next = Math.min(Math.max(index + delta, 0), list.length - 1);
      if (next === index) return;
      index = next;
      for (const listener of listeners) listener(false);
    },
    listen: (onPop) => {
      listeners.add(onPop);
      return () => listeners.delete(onPop);
    },
  };
}

export type Router = ReturnType<typeof createRouter>;

export interface RouterOptions {
  /**
   * Resolves when the elements of the route being opened can draw (app/lazy.tsx screensReady).
   * The move between screens waits for it, at most `SCREEN_WAIT_MS`.
   */
  ready?: (elements: readonly ReactNode[]) => Promise<void>;
}

function createRouter(routes: RouteObject[], entries: Entries, options: RouterOptions = {}) {
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  const router = {
    routes,
    state: { location: entries.current(), historyAction: 'POP' } as RouterState,
    /** Listens to Back and Forward while anything subscribes. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      stop ??= entries.listen((animated) =>
        set({ location: entries.current(), historyAction: 'POP' }, animated),
      );
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) router.dispose();
      };
    },
    navigate: ((to: To | number, options: NavigateOptions = {}) => {
      if (typeof to === 'number') {
        entries.go(to);
        return Promise.resolve();
      }
      const location = parseTo(to, options.state ?? null);
      // A link to the page that is open replaces it, as a second tap should not add an entry.
      const replace = options.replace ?? pathOf(location) === pathOf(router.state.location);
      if (replace) entries.replace(location);
      else entries.push(location);
      set({ location, historyAction: replace ? 'REPLACE' : 'PUSH' });
      return Promise.resolve();
    }) as NavigateFunction,
    dispose: () => {
      stop?.();
      stop = null;
    },
  };
  let moves = 0;
  const set = (state: RouterState, animated = false) => {
    const move = ++moves;
    const apply = () => {
      // A new screen opens at its top. Just before it draws, so a screen that keeps its own place
      // (the Expenses list, the page under a desktop panel) puts it back. Back keeps the browser's.
      const moved = state.location.pathname !== router.state.location.pathname;
      if (moved && state.historyAction !== 'POP') entries.toTop();
      router.state = state;
      for (const listener of listeners) listener();
    };
    const go = () => {
      // A later move replaced this one while its screen loaded.
      if (move !== moves) return;
      if (animated) apply();
      else if (!screensMove()) apply();
      else moveScreens(apply, directionOf(router.state.location.pathname, state.location.pathname));
    };
    if (options.ready === undefined || !screensMove()) {
      go();
      return;
    }
    // The old screen stays, and answers taps, until the new one's code is in: then it moves to a
    // whole screen, never to a loading block. A slow chunk (a bad connection) waits no longer
    // than SCREEN_WAIT_MS, then the screen shows its own loading state.
    const elements = matchRoutes(routes, state.location.pathname)?.branch.map((r) => r.element);
    const ready = options.ready(elements ?? []);
    Promise.race([ready, delay(SCREEN_WAIT_MS)]).then(go, go);
  };
  return router;
}

/** A move deeper (a list to one of its rows), back up, or across (one tab to another). */
type Direction = 'forward' | 'back' | 'across';

function directionOf(from: string, to: string): Direction {
  const depth = (path: string) => path.split('/').filter(Boolean).length;
  const [a, b] = [depth(from), depth(to)];
  return b > a ? 'forward' : b < a ? 'back' : 'across';
}

/** The longest the old screen stays while the new one loads its code. */
const SCREEN_WAIT_MS = 1000;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Draws the move between two screens as a view transition (styles/motion.css), marked with its
 * direction on <html>. Browsers without view transitions, and reduced motion, just change the screen.
 */
/**
 * Whether a move between screens is drawn: not in a browser without view transitions (nor in
 * tests), and not under reduced motion. Then the screen changes at once, as it always did, and a
 * screen opened for the first time shows its own loading state while its code comes.
 */
function screensMove(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.startViewTransition !== undefined &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function moveScreens(apply: () => void, direction: Direction) {
  const root = document.documentElement;
  root.dataset['nav'] = direction;
  const move = document.startViewTransition(() => flushSync(apply));
  const clear = () => {
    if (root.dataset['nav'] === direction) delete root.dataset['nav'];
  };
  move.finished.then(clear, clear);
  // A move that starts before the last one ends skips the last one's animation, and its `ready`
  // rejects ("Transition was skipped"). The screen still changed: nothing is wrong.
  move.ready.then(
    () => undefined,
    () => undefined,
  );
}

export const createBrowserRouter = (routes: RouteObject[], options?: RouterOptions) =>
  createRouter(routes, browserEntries(), options);

export const createMemoryRouter = (
  routes: RouteObject[],
  options: RouterOptions & { initialEntries?: (string | Partial<Location>)[] } = {},
) => createRouter(routes, memoryEntries(options.initialEntries ?? ['/']), options);

/** The params of `pattern` in `pathname`, or null when it does not match. */
export function matchPath(
  pattern: string,
  pathname: string,
): { params: Record<string, string> } | null {
  if (pattern === '*') return { params: {} };
  const want = pattern.split('/').filter(Boolean);
  const have = pathname.split('/').filter(Boolean);
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    const value = have[i] ?? '';
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(value);
    else if (part.toLowerCase() !== value.toLowerCase()) return null;
  }
  return { params };
}

/** The routes from the table's root to the first leaf whose path matches, with its params. */
interface RouteMatch {
  branch: RouteObject[];
  params: Record<string, string>;
}

function matchRoutes(routes: RouteObject[], pathname: string): RouteMatch | null {
  for (const route of routes) {
    if (route.children !== undefined) {
      const inner = matchRoutes(route.children, pathname);
      if (inner !== null) return { branch: [route, ...inner.branch], params: inner.params };
    } else if (route.path !== undefined) {
      const match = matchPath(route.path, pathname);
      if (match !== null) return { branch: [route], params: match.params };
    }
  }
  return null;
}

interface RouterContextValue {
  location: Location;
  action: NavigationType;
  navigate: NavigateFunction;
  params: Record<string, string>;
  /** The matched routes, from the table's root to the leaf. */
  branch: RouteObject[];
  /** The element of the route that `pathname` would open, or null when none matches. */
  elementAt: (pathname: string) => ReactNode;
}

const RouterContext = createContext<RouterContextValue | null>(null);
const OutletContext = createContext<ReactNode>(null);

function useRouter(): RouterContextValue {
  const value = useContext(RouterContext);
  if (value === null) throw new Error('This component needs a router');
  return value;
}

/** Shows `fallback` when its children throw, until the location changes. */
class RouteErrorBoundary extends Component<
  { fallback: ReactNode; locationKey: string; children: ReactNode },
  { failedAt: string | null }
> {
  override state = { failedAt: null as string | null };
  static getDerivedStateFromError() {
    return { failedAt: '' };
  }
  static getDerivedStateFromProps(
    props: { locationKey: string },
    state: { failedAt: string | null },
  ) {
    if (state.failedAt === '') return { failedAt: props.locationKey };
    return state.failedAt !== null && state.failedAt !== props.locationKey
      ? { failedAt: null }
      : null;
  }
  override render() {
    return this.state.failedAt === null ? this.props.children : this.props.fallback;
  }
}

function useRouterValue(router: Router): RouterContextValue {
  const state = useSyncExternalStore(router.subscribe, () => router.state);
  const match = useMemo(
    () => matchRoutes(router.routes, state.location.pathname),
    [router.routes, state.location.pathname],
  );
  return useMemo(
    () => ({
      location: state.location,
      action: state.historyAction,
      navigate: router.navigate,
      params: match?.params ?? {},
      branch: match?.branch ?? [],
      elementAt: (pathname: string) => matchRoutes(router.routes, pathname)?.branch.at(-1)?.element,
    }),
    [state, router.navigate, router.routes, match],
  );
}

export function RouterProvider({ router }: { router: Router }) {
  const value = useRouterValue(router);
  // Rendered from the leaf up: each route's element gets the one below it as its outlet.
  const tree = value.branch.reduceRight<ReactNode>((outlet, route) => {
    const element = (
      <OutletContext.Provider value={outlet}>{route.element ?? outlet}</OutletContext.Provider>
    );
    if (route.errorElement === undefined) return element;
    return (
      <RouteErrorBoundary fallback={route.errorElement} locationKey={value.location.key}>
        {element}
      </RouteErrorBoundary>
    );
  }, null);
  return <RouterContext.Provider value={value}>{tree}</RouterContext.Provider>;
}

/** A router with no route table, for rendering one component in a test. */
export function MemoryRouter({
  initialEntries,
  children,
}: {
  initialEntries?: string[];
  children: ReactNode;
}) {
  const [router] = useState(() => createMemoryRouter([], { initialEntries }));
  const value = useRouterValue(router);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export const Outlet = () => <>{useContext(OutletContext)}</>;
export const useLocation = () => useRouter().location;
export const useNavigationType = () => useRouter().action;
export const useNavigate = () => useRouter().navigate;
/** The element of the route at `pathname`, for a screen drawn behind a panel (features/layout/panels.ts). */
export const useElementAt = () => useRouter().elementAt;
export const useParams = <T extends string = string>() =>
  useRouter().params as Partial<Record<T, string>>;
export const useInRouterContext = () => useContext(RouterContext) !== null;
export const useSearchParams = () => [new URLSearchParams(useRouter().location.search)] as const;

export function Navigate({ to, replace, state }: { to: To } & NavigateOptions) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate(to, { replace, state });
    // Once, as the element is rendered to move away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> &
  NavigateOptions & { to: To };

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { to, replace, state, onClick, target, ...rest },
  ref,
) {
  const navigate = useNavigate();
  const click = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      const plain = !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey;
      // A new tab, a download or a modified click is the browser's.
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        !plain ||
        (target ?? '_self') !== '_self'
      ) {
        return;
      }
      event.preventDefault();
      void navigate(to, { replace, state });
    },
    [navigate, onClick, replace, state, target, to],
  );
  const href = typeof to === 'string' ? to : pathOf({ search: '', hash: '', ...to });
  return <a ref={ref} href={href} target={target} onClick={click} {...rest} />;
});

/** A link that is marked while its path is open: `active` class and `aria-current="page"`. */
export function NavLink({ end, className, ...props }: LinkProps & { end?: boolean }) {
  const { pathname } = useLocation();
  const to = typeof props.to === 'string' ? parseTo(props.to).pathname : props.to.pathname;
  const active = end === true ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  return (
    <Link
      {...props}
      className={[className, active ? 'active' : null].filter(Boolean).join(' ')}
      aria-current={active ? 'page' : undefined}
    />
  );
}
