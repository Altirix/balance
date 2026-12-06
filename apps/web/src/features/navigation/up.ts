import { useCallback, useEffect } from 'react';
import {
  useLocation,
  useNavigate,
  useNavigationType,
  type Location,
  type NavigateFunction,
} from 'react-router-dom';

/**
 * The back arrow is "up", one rule for the whole app:
 *
 * 1. Each screen has a fixed parent (the `backTo` of its header). A link that opens a child from
 *    a screen that is not its fixed parent (Add expense from the group home) passes the origin
 *    with `originState(location)`. Then the origin is the parent.
 * 2. Back goes to that parent. When the entry right below this one in the history is the parent
 *    (the usual case: the parent opened this screen), Back pops it (`navigate(-1)`), so the parent
 *    comes back as it was, with its own origin, and the history never grows A, B, A, B.
 * 3. Otherwise (the screen was opened by a link from elsewhere, or after a reload lost the
 *    trail), Back replaces this entry with the parent, and hands the parent the origin it had.
 *
 * So Back never leads to a screen deeper than the current one, and pressing it again keeps
 * going up. The trail of entries is kept here (and in session storage, for a reload), because
 * the router does not say what the previous entry is.
 */

/** What a link puts in the router state of the child: where it was opened from. */
export interface Origin {
  /** Path and query of the screen that opened the child. */
  from: string;
  /** The router state that screen had, given back to it when Back has to replace. */
  fromState: unknown;
}

/** Router state for a link to a child screen: remembers this screen as the origin. */
export function originState(location: Pick<Location, 'pathname' | 'search' | 'state'>): Origin {
  return { from: location.pathname + location.search, fromState: location.state ?? null };
}

/** The origin a link passed, if any. Only an in-app path counts. */
export function readOrigin(state: unknown): Origin | null {
  if (typeof state !== 'object' || state === null) return null;
  const from = (state as { from?: unknown }).from;
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return null;
  return { from, fromState: (state as { fromState?: unknown }).fromState ?? null };
}

interface Entry {
  key: string;
  path: string;
}

const STORAGE_KEY = 'balance.trail';
const MAX_ENTRIES = 50;

let trail: Entry[] = [];
let cursor = -1;

function load(): void {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return;
    const saved = JSON.parse(raw) as { trail?: Entry[]; cursor?: number };
    if (Array.isArray(saved.trail) && typeof saved.cursor === 'number') {
      trail = saved.trail.filter((e) => typeof e?.key === 'string' && typeof e.path === 'string');
      cursor = Math.min(saved.cursor, trail.length - 1);
    }
  } catch {
    // No storage: the trail starts empty, and Back replaces instead of popping.
  }
}

function save(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ trail, cursor }));
  } catch {
    // Not kept over a reload. Back still works, it replaces.
  }
}

let loaded = false;

/** Records the current entry. Called by the app shell on every location change. */
export function recordEntry(key: string, path: string, action: 'PUSH' | 'REPLACE' | 'POP'): void {
  if (!loaded) {
    loaded = true;
    load();
  }
  const current = trail[cursor];
  if (current !== undefined && current.key === key && current.path === path) return;
  const entry = { key, path };
  if (action === 'PUSH') {
    trail = [...trail.slice(0, cursor + 1), entry].slice(-MAX_ENTRIES);
    cursor = trail.length - 1;
  } else if (action === 'REPLACE' && cursor >= 0) {
    trail = [...trail.slice(0, cursor), entry, ...trail.slice(cursor + 1)];
  } else {
    // A pop (Back or Forward of the browser, or a reload): find the entry, or start again.
    const at = trail.findIndex((e) => e.key === key && e.path === path);
    if (at >= 0) cursor = at;
    else {
      trail = [entry];
      cursor = 0;
    }
  }
  save();
}

/** The path of the entry below the current one, when this tab knows it. */
export function previousPath(): string | null {
  return cursor > 0 ? (trail[cursor - 1]?.path ?? null) : null;
}

/** Forget the trail. For tests. */
export function resetTrail(): void {
  trail = [];
  cursor = -1;
  loaded = true;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing kept.
  }
}

/** Keeps the trail in step with the router. Rendered once by the app shell. */
export function useRecordTrail(): void {
  const location = useLocation();
  const action = useNavigationType();
  useEffect(() => {
    recordEntry(location.key, location.pathname + location.search, action);
  }, [location.key, location.pathname, location.search, action]);
}

/** Where Back leads from this location: the origin a link passed, else the fixed parent. */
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

/** A function that goes up from this screen to `parent` (or the origin), as the rule above says. */
export function useGoUp(parent: string, parentState?: unknown): () => void {
  const location = useLocation();
  const navigate = useNavigate();
  return useCallback(() => {
    const up = upTarget(location.state, parent, parentState);
    if (up.pop) void navigate(-1);
    else void navigate(up.to, { replace: true, state: up.state });
  }, [location.state, navigate, parent, parentState]);
}

/**
 * Leaves a screen for its parent after an action (a save, a delete), by the same rule: a pop
 * when the parent is the entry below, else a replace. Never a push, so a finished form is not
 * left between the parent and the next screen.
 */
export function navigateUp(navigate: NavigateFunction, to: string): void {
  if (previousPath() === to) void navigate(-1);
  else void navigate(to, { replace: true });
}
