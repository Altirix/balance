import { useSyncExternalStore } from 'react';
import { moveScreens, screensMove } from '../../app/screen-move';

/**
 * Light or dark. The device follows the system until the member picks one with the theme
 * toggle (boards Landing and Desktop); the pick is kept on this device. The resolved theme is
 * written to `<html data-theme>`, which styles/tokens.css reads.
 */
export type Theme = 'light' | 'dark';

const KEY = 'balance:theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
const listeners = new Set<() => void>();

function stored(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    // Storage may be blocked: follow the system.
    return null;
  }
}

function system(): Theme {
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

/** The theme in use now: the member's pick, else the system's. */
function currentTheme(): Theme {
  return stored() ?? system();
}

/** Writes `theme` (the pick or the system's) to the page and tells the toggle. */
function apply(theme: Theme = currentTheme()): void {
  document.documentElement.dataset.theme = theme;
  for (const listener of listeners) listener();
}

/** Writes the theme to the page and follows system changes. Call once, before the first render. */
export function startTheme(): void {
  apply();
  window.matchMedia(DARK_QUERY).addEventListener('change', () => apply());
}

/** Switches to the other theme and keeps the pick on this device (when storage allows). */
export function toggleTheme(): void {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  try {
    window.localStorage.setItem(KEY, next);
  } catch {
    // Not kept, but still applied for this visit.
  }
  // The page fades from one theme to the other (styles/motion.css), or changes at once.
  if (screensMove()) moveScreens(() => apply(next), 'theme');
  else apply(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The theme in use, for the toggle's icon. */
export function useTheme(): Theme {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'),
    () => 'light',
  );
}
