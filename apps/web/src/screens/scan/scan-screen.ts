import { createContext, useContext } from 'react';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { ScanFlowState } from './scan-flow';

/** What every view of the scan screen reads: the group, the scan session, and the way out. */
export interface ScanScreen {
  ctx: ExpenseScreenContext;
  flow: ScanFlowState;
  /** Up to the form the scan was opened from. */
  back: () => void;
  /** The Photos sheet: it stays open while a change reads the receipt, and is there on return. */
  photosOpen: boolean;
  setPhotosOpen: (open: boolean) => void;
}

export const ScanScreenContext = createContext<ScanScreen | null>(null);

/** The scan screen around this view (ScanReceipt provides it). */
export function useScanScreen(): ScanScreen {
  const screen = useContext(ScanScreenContext);
  if (screen === null) throw new Error('A scan view is drawn outside the scan screen');
  return screen;
}

/**
 * The ref of the heading of each view of the scan: the heading takes focus when its view shows,
 * so a screen reader hears the new view. One function for every view, so React calls it only
 * when a heading comes or goes, never on a redraw.
 */
export function focusTitle(title: HTMLElement | null): void {
  title?.focus();
}
