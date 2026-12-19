// eslint-disable-next-line no-restricted-imports -- the shell's layout (outside the scan) follows the scan's screen; a layout effect so the move happens before paint
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { useWide } from './wide';

/*
 * On a wide window the scan starts in the New expense panel (board DesktopScanPanel). Once the
 * receipt is read its screens need the whole window (boards ScanItemsDesk*), so the scan says so
 * here and the shell shows it as a page of its own.
 */

let whole = false;
const listeners = new Set<() => void>();

export function setScanWhole(next: boolean): void {
  if (next === whole) return;
  whole = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the scan shows a read receipt. */
export function useScanWhole(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => whole,
    () => false,
  );
}

/** On a wide window a move between panel and whole window opens the screen again: `onMove` first. */
export function useScanPlace(needsWhole: boolean, inPanel: boolean, onMove: () => void): void {
  const wide = useWide();
  useLayoutEffect(() => {
    if (wide && needsWhole === inPanel) onMove();
    setScanWhole(needsWhole);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the place it needs changes
  }, [needsWhole]);
}
