import { useSyncExternalStore } from 'react';

/**
 * Width from which screens use their desktop board (LandingDesktop, Desktop). The desktop boards
 * are drawn at 1280px with a 520px and a 360px column and a 64px gap; below this width those
 * columns would wrap, so the phone layout is used instead.
 */
export const WIDE_QUERY = '(min-width: 960px)';

function query(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null;
}

function subscribe(listener: () => void): () => void {
  const list = query();
  list?.addEventListener('change', listener);
  return () => list?.removeEventListener('change', listener);
}

/** True when the window is wide enough for the desktop board. */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false,
  );
}
