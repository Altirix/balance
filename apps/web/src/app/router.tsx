import { isRecord } from '@balance/core';
import {
  Component,
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { inBackground } from './background';
import { moveScreens, screensMove, type MoveKind } from './screen-move';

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

type NavigationType = 'POP' | 'PUSH' | 'REPLACE';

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

const pathOf = (l: Pick<Location, 'pathname' | 'search' | 'hash'>) =>
  l.pathname + l.search + l.hash;

function browserEntries(): Entries {
  const read = (): Location => {
    const kept: unknown = window.history.state;
    const { pathname, search, hash } = window.location;
    if (!isRecord(kept)) return { pathname, search, hash, state: null, key: 'default' };
    const key = typeof kept.key === 'string' ? kept.key : 'default';
    return { pathname, search, hash, state: kept.state ?? null, key };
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
    current: () => {
      const location = list[index];
      if (location === undefined) throw new Error('The memory router has no entry');
      return location;
    },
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
  const first: RouterState = { location: entries.current(), historyAction: 'POP' };
  function navigate(to: To, options?: NavigateOptions): Promise<void>;
  function navigate(delta: number): Promise<void>;
  function navigate(to: To | number, options: NavigateOptions = {}): Promise<void> {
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
  }
  const router = {
    routes,
    state: first,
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
    navigate: navigate satisfies NavigateFunction,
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
      // The same screen again (a search or a state change on it) has nothing to move.
      else if (!screensMove() || state.location.pathname === router.state.location.pathname)
        apply();
      else
        moveScreens(apply, moveOf(routes, router.state.location.pathname, state.location.pathname));
    };
    if (options.ready === undefined || !screensMove()) {
      go();
      return;
    }
    // The old screen stays, and answers taps, until the new one's code is in: then it moves to a
    // whole screen, never to a loading block.
    readyFor(state.location).then(go, go);
  };
  /**
   * Resolves when the screen at `location` can draw whole. A slow chunk (a bad connection) waits
   * no longer than SCREEN_WAIT_MS, then the screen shows its own loading state.
   */
  const readyFor = (location: Location): Promise<void> => {
    if (options.ready === undefined) return Promise.resolve();
    const elements = matchRoutes(routes, location.pathname)?.branch.map((r) => r.element);
    return Promise.race([options.ready(elements ?? []), delay(SCREEN_WAIT_MS)]);
  };
  return Object.assign(router, {
    /** The first screen's code is in (main.tsx draws it behind the boot screen until then). */
    firstScreenReady: () => readyFor(first.location),
  });
}

/**
 * How a move is drawn: between two frames (the start page and a group's tabs share no parts) the
 * whole page fades, else by how deep each path is.
 */
function moveOf(routes: RouteObject[], from: string, to: string): MoveKind {
  const frameOf = (path: string) => matchRoutes(routes, path)?.branch[0];
  return frameOf(from) === frameOf(to) ? directionOf(from, to) : 'page';
}

function directionOf(from: string, to: string): MoveKind {
  const depth = (path: string) => path.split('/').filter(Boolean).length;
  const [a, b] = [depth(from), depth(to)];
  return b > a ? 'forward' : b < a ? 'back' : 'across';
}

/** The longest the old screen stays while the new one loads its code. */
const SCREEN_WAIT_MS = 1000;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const createBrowserRouter = (routes: RouteObject[], options?: RouterOptions) =>
  createRouter(routes, browserEntries(), options);

export const createMemoryRouter = (
  routes: RouteObject[],
  options: RouterOptions & { initialEntries?: (string | Partial<Location>)[] } = {},
) => createRouter(routes, memoryEntries(options.initialEntries ?? ['/']), options);

/** A path part decoded, or null when its percent-escapes are broken (`/expenses/%`). */
function decodePart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * The params of `pattern` in `pathname`, or null when it does not match. A param that cannot be
 * decoded does not match, so a broken address shows Not found rather than a crash. Nor does a name
 * that every object has, such as `__proto__`: a screen would find it in any record it looks in.
 */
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
    if (part.startsWith(':')) {
      const decoded = decodePart(value);
      if (decoded === null || decoded in {}) return null;
      params[part.slice(1)] = decoded;
    } else if (part.toLowerCase() !== value.toLowerCase()) return null;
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
  override state: { failedAt: string | null } = { failedAt: null };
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

/** The context value of each router state, made once, so readers draw again only on a move. */
const contextValues = new WeakMap<RouterState, RouterContextValue>();

function contextValue(router: Router): RouterContextValue {
  const { state } = router;
  let value = contextValues.get(state);
  if (value === undefined) {
    const match = matchRoutes(router.routes, state.location.pathname);
    value = {
      location: state.location,
      action: state.historyAction,
      navigate: router.navigate,
      params: match?.params ?? {},
      branch: match?.branch ?? [],
      elementAt: (pathname: string) => matchRoutes(router.routes, pathname)?.branch.at(-1)?.element,
    };
    contextValues.set(state, value);
  }
  return value;
}

function useRouterValue(router: Router): RouterContextValue {
  const value = () => contextValue(router);
  return useSyncExternalStore(router.subscribe, value, value);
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

/** @internal A router with no route table, for one component in a test or a parts picture. */
export function MemoryRouter({
  initialEntries,
  children,
}: {
  initialEntries?: string[];
  children: ReactNode;
}) {
  const router = useRef<Router | null>(null);
  router.current ??= createMemoryRouter([], { initialEntries });
  const value = useRouterValue(router.current);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export const Outlet = () => <>{useContext(OutletContext)}</>;
export const useLocation = () => useRouter().location;
export const useNavigationType = () => useRouter().action;
export const useNavigate = () => useRouter().navigate;
/** The element of the route at `pathname`, for a screen drawn behind a panel (features/layout/panels.ts). */
export const useElementAt = () => useRouter().elementAt;
/**
 * The params of the open route; any may be missing. `T` names the ones a screen reads, for the
 * reader only: the route table, not the type, says which exist.
 */
export function useParams<T extends string = string>(): Readonly<Partial<Record<T, string>>> {
  const params: Readonly<Partial<Record<string, string>>> = useRouter().params;
  return params;
}
export const useInRouterContext = () => useContext(RouterContext) !== null;
export const useSearchParams = () => [new URLSearchParams(useRouter().location.search)] as const;

export function Navigate({ to, replace, state }: { to: To } & NavigateOptions) {
  const navigate = useNavigate();
  // Once, as the element is drawn to move away.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) return;
    moved.current = true;
    inBackground(navigate(to, { replace, state }));
  }, [navigate, to, replace, state]);
  return null;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> &
  NavigateOptions & { to: To };

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { to, replace, state, onClick, target, ...rest },
  ref,
) {
  const navigate = useNavigate();
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const plain = !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey;
    // A new tab, a download or a modified click is the browser's.
    if (event.defaultPrevented || event.button !== 0 || !plain || (target ?? '_self') !== '_self') {
      return;
    }
    event.preventDefault();
    inBackground(navigate(to, { replace, state }));
  };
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
