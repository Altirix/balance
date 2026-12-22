import {
  useLocation,
  useNavigate,
  useNavigationType,
  type Location,
  type NavigateFunction,
} from './router';
import { useAsyncEffect } from '../components/useTask';

/*
 * Back is "up", one rule for the whole app. Each screen has a fixed parent (its header's
 * `backTo`); a link that opens a child from elsewhere passes its origin (`originState`), which then
 * is the parent. When the history entry right below is that parent, Back pops it, so it comes back
 * as it was and the history never grows A, B, A, B. Otherwise (a link from elsewhere, a reload)
 * Back replaces this entry with the parent and hands it its origin. So Back never goes deeper.
 * The router does not say what the previous entry is, so the trail is kept here, in memory: after
 * a reload Back replaces, which still goes up.
 */

export interface Origin {
  /** Path and query of the screen that opened the child. */
  from: string;
  /** Its router state, given back when Back has to replace. */
  fromState: unknown;
}

export function originState(location: Pick<Location, 'pathname' | 'search' | 'state'>): Origin {
  return { from: location.pathname + location.search, fromState: location.state ?? null };
}

/** The origin a link passed, if any. Only an in-app path counts. */
export function readOrigin(state: unknown): Origin | null {
  if (typeof state !== 'object' || state === null || !('from' in state)) return null;
  const { from } = state;
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return null;
  return { from, fromState: ('fromState' in state ? state.fromState : null) ?? null };
}

const MAX_ENTRIES = 50;

let trail: { key: string; path: string }[] = [];
let cursor = -1;

export function recordEntry(key: string, path: string, action: 'PUSH' | 'REPLACE' | 'POP'): void {
  const current = trail[cursor];
  if (current !== undefined && current.key === key && current.path === path) return;
  const entry = { key, path };
  if (action === 'PUSH') {
    trail = [...trail.slice(0, cursor + 1), entry].slice(-MAX_ENTRIES);
    cursor = trail.length - 1;
  } else if (action === 'REPLACE' && cursor >= 0) {
    trail = [...trail.slice(0, cursor), entry, ...trail.slice(cursor + 1)];
  } else {
    // Back or Forward of the browser, or a reload: find the entry, or start again.
    cursor = trail.findIndex((e) => e.key === key && e.path === path);
    if (cursor < 0) {
      trail = [entry];
      cursor = 0;
    }
  }
}

/** The path of the entry below the current one, when this tab knows it. */
export function previousPath(): string | null {
  return cursor > 0 ? (trail[cursor - 1]?.path ?? null) : null;
}

/** @internal For tests. */
export function resetTrail(): void {
  trail = [];
  cursor = -1;
}

/** Rendered once by the app shell. */
export function useRecordTrail(): void {
  const location = useLocation();
  const action = useNavigationType();
  useAsyncEffect(() => {
    recordEntry(location.key, location.pathname + location.search, action);
  }, [location.key, location.pathname, location.search, action]);
}

/** Where Back leads: the origin a link passed, else the fixed parent. */
export function upTarget(
  state: unknown,
  parent: string,
  parentState?: unknown,
): { to: string; state: unknown; pop: boolean } {
  const origin = readOrigin(state);
  const to = origin?.from ?? parent;
  return {
    to,
    state: origin ? origin.fromState : (parentState ?? null),
    pop: previousPath() === to,
  };
}

export function useGoUp(parent: string, parentState?: unknown): () => void {
  const location = useLocation();
  const navigate = useNavigate();
  return () => {
    const up = upTarget(location.state, parent, parentState);
    const moved = up.pop ? navigate(-1) : navigate(up.to, { replace: true, state: up.state });
    moved.catch(reportError);
  };
}

/** Leaves for the parent after an action by the same rule; never a push, so no form is left behind. */
export function navigateUp(navigate: NavigateFunction, to: string): void {
  const moved = previousPath() === to ? navigate(-1) : navigate(to, { replace: true });
  moved.catch(reportError);
}
