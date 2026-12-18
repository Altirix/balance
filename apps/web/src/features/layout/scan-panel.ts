// eslint-disable-next-line no-restricted-imports -- the shell's layout (outside the scan) follows the scan's screen; a layout effect so the move happens before paint
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { useWide } from './wide';

/*
 * On a wide window the scan starts in the New expense panel (board DesktopScanPanel): Read a
 * receipt, the camera and the reading. Once the receipt is read, its screens need the whole window
 * (the receipt, the list and the open item: boards ScanItemsDesk*), so the scan says so here and
 * the shell shows it as a page of its own.
 */

let whole = false;
const listeners = new Set<() => void>();

/** Whether the scan's screen needs the whole window. Kept until it says otherwise. */
export function setScanWhole(next: boolean): void {
  if (next === whole) return;
  whole = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the scan shows a read receipt (Scanned receipt, Compare, its New expense). */
export function useScanWhole(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => whole,
    () => false,
  );
}

/**
 * The scan's screen says where it needs to be. On a wide window a move between the panel and the
 * whole window opens the screen again in its new place: `onMove` runs first, so that screen can
 * carry on with this one's session.
 */
export function useScanPlace(needsWhole: boolean, inPanel: boolean, onMove: () => void): void {
  const wide = useWide();
  useLayoutEffect(() => {
    if (wide && needsWhole === inPanel) onMove();
    setScanWhole(needsWhole);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the place it needs changes
  }, [needsWhole]);
}
