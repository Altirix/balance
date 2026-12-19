import { useSyncExternalStore } from 'react';
import { moveScreens, screensMove } from '../../app/screen-move';

/*
 * Light or dark: the system's until the member picks one with the toggle; the pick is kept on this
 * device. Written to `<html data-theme>`, which styles/tokens.css reads.
 */
type Theme = 'light' | 'dark';

const KEY = 'balance:theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
const listeners = new Set<() => void>();

function currentTheme(): Theme {
  try {
    const value = window.localStorage.getItem(KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // Storage may be blocked: follow the system.
  }
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

function apply(theme: Theme = currentTheme()): void {
  document.documentElement.dataset.theme = theme;
  for (const listener of listeners) listener();
}

/** Call once, before the first render. */
export function startTheme(): void {
  apply();
  window.matchMedia(DARK_QUERY).addEventListener('change', () => apply());
}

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

/** For the toggle's icon. */
export function useTheme(): Theme {
  return useSyncExternalStore(
    subscribe,
    () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'),
    () => 'light',
  );
}
