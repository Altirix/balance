import { useSyncExternalStore } from 'react';

// The desktop boards are drawn at 1280px with 520px and 360px columns and a 64px gap; below this
// they would wrap, so the phone layout is used.
const WIDE_QUERY = '(min-width: 960px)';

const query = () =>
  typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null;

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
